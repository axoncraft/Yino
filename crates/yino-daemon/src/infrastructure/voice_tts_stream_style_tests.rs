//! 流式 TTS 跨句 style 透传与 cue 默认语气回环测试。

use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;

use super::{TtsStreamEvent, TtsStreamHandle};
use crate::infrastructure::gateway_http::{VoiceTtsConfig, VolcTtsConfig};

fn volc_event_frame(message_type: u8, flags: u8, event: i32, payload: &[u8]) -> Vec<u8> {
    let mut frame = vec![0x11, (message_type << 4) | flags, 0x10, 0x00];
    frame.extend_from_slice(&event.to_be_bytes());
    frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    frame.extend_from_slice(payload);
    frame
}

fn volc_audio_frame(session_id: &str, pcm: &[u8]) -> Vec<u8> {
    let mut frame = vec![0x11, 0xB4, 0x10, 0x00];
    frame.extend_from_slice(&352i32.to_be_bytes());
    frame.extend_from_slice(&(session_id.len() as u32).to_be_bytes());
    frame.extend_from_slice(session_id.as_bytes());
    frame.extend_from_slice(&(pcm.len() as u32).to_be_bytes());
    frame.extend_from_slice(pcm);
    frame
}

fn parse_volc_start_or_task(frame: &[u8]) -> (i32, String, String) {
    let event = i32::from_be_bytes(frame[4..8].try_into().unwrap());
    if event == 1 || event == 2 {
        return (event, String::new(), String::new());
    }
    let sid_len = u32::from_be_bytes(frame[8..12].try_into().unwrap()) as usize;
    let sid = String::from_utf8(frame[12..12 + sid_len].to_vec()).unwrap();
    let pay_off = 12 + sid_len;
    let pay_len = u32::from_be_bytes(frame[pay_off..pay_off + 4].try_into().unwrap()) as usize;
    let payload = String::from_utf8(frame[pay_off + 4..pay_off + 4 + pay_len].to_vec()).unwrap();
    (event, sid, payload)
}

#[test]
fn volc_stream_reuses_same_style_and_switches_on_style_change() {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let recorded = Arc::new(Mutex::new(Vec::<(String, Option<String>)>::new()));
    let recorded_srv = Arc::clone(&recorded);
    let listener = rt.block_on(TcpListener::bind("127.0.0.1:0")).unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        rt.block_on(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let recorded_srv = Arc::clone(&recorded_srv);
                tokio::spawn(async move {
                    let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
                    let mut active_style: Option<String> = None;
                    let mut active_sid = String::new();
                    while let Some(Ok(Message::Binary(bytes))) = ws.next().await {
                        let (event, sid, payload) = parse_volc_start_or_task(&bytes);
                        match event {
                            1 => {
                                let _ = ws
                                    .send(Message::Binary(
                                        volc_event_frame(0x09, 0x04, 50, b"{}").into(),
                                    ))
                                    .await;
                            }
                            100 => {
                                active_style = serde_json::from_str::<serde_json::Value>(&payload)
                                    .ok()
                                    .and_then(|json| {
                                        json.pointer("/req_params/additions")
                                            .and_then(|v| v.as_str())
                                            .and_then(|raw| {
                                                serde_json::from_str::<serde_json::Value>(raw).ok()
                                            })
                                    })
                                    .and_then(|v| {
                                        v.get("context_texts")
                                            .and_then(|a| a.get(0))
                                            .and_then(|s| s.as_str())
                                            .map(str::to_owned)
                                    });
                                active_sid = sid;
                                let _ = ws
                                    .send(Message::Binary(
                                        volc_event_frame(0x09, 0x04, 150, b"{}").into(),
                                    ))
                                    .await;
                            }
                            200 => {
                                let json: serde_json::Value =
                                    serde_json::from_str(&payload).unwrap();
                                let text = json
                                    .pointer("/req_params/text")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_owned();
                                recorded_srv
                                    .lock()
                                    .unwrap()
                                    .push((text, active_style.clone()));
                                let _ = ws
                                    .send(Message::Binary(
                                        volc_audio_frame(&active_sid, &vec![1u8; 300]).into(),
                                    ))
                                    .await;
                            }
                            102 => {
                                let _ = ws
                                    .send(Message::Binary(
                                        volc_event_frame(0x09, 0x04, 152, b"{}").into(),
                                    ))
                                    .await;
                            }
                            2 => break,
                            _ => {}
                        }
                    }
                });
            }
        });
    });

    let cfg = VolcTtsConfig {
        endpoint: format!("ws://{addr}/volc"),
        api_key: "ak-test".to_owned(),
        resource_id: "seed-tts-2.0".to_owned(),
        speaker: "zh_female_test".to_owned(),
        speech_rate: 0,
    };
    let handle = TtsStreamHandle::spawn(VoiceTtsConfig::Volc(cfg));
    assert!(handle.warmup(Duration::from_secs(2)).is_ok());
    handle.speak(1, "第一句。".to_owned(), Some("warm".to_owned()));
    handle.speak(1, "第二句。".to_owned(), Some("warm".to_owned()));
    handle.speak(1, "第三句。".to_owned(), Some("serious".to_owned()));
    handle.finish_turn(1);

    let mut audio_ends = 0usize;
    let mut prev_seq = 0u32;
    while let Some(ev) = handle.recv_timeout(Duration::from_secs(2)) {
        match ev {
            TtsStreamEvent::Audio { epoch: 1, seq, .. } => {
                assert!(seq > prev_seq, "跨段 seq 必须严格递增");
                prev_seq = seq;
            }
            TtsStreamEvent::AudioEnd { epoch: 1 } => {
                audio_ends += 1;
                break;
            }
            _ => {}
        }
    }
    assert_eq!(audio_ends, 1, "跨 style 切换只发一次 AudioEnd");
    let got = recorded.lock().unwrap().clone();
    assert_eq!(
        got,
        vec![
            ("第一句。".to_owned(), Some("warm".to_owned())),
            ("第二句。".to_owned(), Some("warm".to_owned())),
            ("第三句。".to_owned(), Some("serious".to_owned())),
        ]
    );

    handle.cue_speak(7, "reunion".to_owned(), "好久不见".to_owned(), None);
    while let Some(ev) = handle.recv_timeout(Duration::from_secs(2)) {
        if matches!(ev, TtsStreamEvent::CueAudio { cue_id: 7, .. }) {
            break;
        }
    }
    let got = recorded.lock().unwrap().clone();
    assert_eq!(got.len(), 4);
    assert!(
        got[3].1.as_deref().is_some_and(|s| s.contains("温和")),
        "reunion cue 应自动映射 warm 语气指令，实际为 {:?}",
        got[3].1
    );
    handle.shutdown();
}
