//! Windows 防休眠 / 防息屏隔离封装（供语音通话期间保持唤醒）。

/// 防休眠守卫：释放时自动恢复操作系统默认电源策略。
pub struct KeepAwakeGuard {
    #[cfg(windows)]
    stop_tx: Option<std::sync::mpsc::Sender<()>>,
    #[cfg(windows)]
    thread: Option<std::thread::JoinHandle<()>>,
}

impl KeepAwakeGuard {
    /// 获取防休眠与防息屏租约。
    #[must_use]
    pub fn acquire() -> Self {
        #[cfg(windows)]
        {
            const ES_CONTINUOUS: u32 = 0x8000_0000;
            const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
            const ES_DISPLAY_REQUIRED: u32 = 0x0000_0002;

            #[link(name = "kernel32")]
            unsafe extern "system" {
                fn SetThreadExecutionState(es_flags: u32) -> u32;
            }

            let (stop_tx, stop_rx) = std::sync::mpsc::channel::<()>();
            let handle = std::thread::Builder::new()
                .name("axon-keep-awake".to_owned())
                .spawn(move || {
                    unsafe {
                        let _ = SetThreadExecutionState(
                            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
                        );
                    }
                    let _ = stop_rx.recv();
                    unsafe {
                        let _ = SetThreadExecutionState(ES_CONTINUOUS);
                    }
                })
                .ok();
            Self {
                stop_tx: Some(stop_tx),
                thread: handle,
            }
        }
        #[cfg(not(windows))]
        {
            Self {}
        }
    }
}

impl Drop for KeepAwakeGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            drop(self.stop_tx.take());
            if let Some(handle) = self.thread.take() {
                let _ = handle.join();
            }
        }
    }
}
