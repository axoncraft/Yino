import React from 'react';

/*
 * 移动端输入坞的「文字 / 语音」模式切换状态机：
 * - 支持在文字输入框与全宽「按住说话」条之间一键切换；
 * - 按住说话定稿写入草稿后自动回到文字模式，方便用户立即核对、编辑或发送。
 */

export type MobileInputMode = 'text' | 'voice';

/** 判定语音听写定稿落入草稿后是否应当自动切回文字模式（纯函数）。 */
export function shouldReturnToTextAfterDictation(
  prevMode: MobileInputMode,
  prevText: string,
  nextText: string,
  wasDictating: boolean,
): boolean {
  return (
    prevMode === 'voice' &&
    wasDictating &&
    nextText.trim().length > 0 &&
    nextText !== prevText
  );
}

export interface UseMobileVoiceInputModeArgs {
  mobile: boolean;
  text: string;
  dictationActive: boolean;
  areaRef: React.RefObject<HTMLTextAreaElement | null>;
  onCloseAttach?: () => void;
}

export function useMobileVoiceInputMode({
  mobile,
  text,
  dictationActive,
  areaRef,
  onCloseAttach,
}: UseMobileVoiceInputModeArgs) {
  const [mode, setMode] = React.useState<MobileInputMode>('text');
  const prevTextRef = React.useRef(text);
  const wasDictatingRef = React.useRef(false);

  React.useEffect(() => {
    if (!mobile) return;
    if (dictationActive) {
      wasDictatingRef.current = true;
    }
    const prevText = prevTextRef.current;
    prevTextRef.current = text;
    if (shouldReturnToTextAfterDictation(mode, prevText, text, wasDictatingRef.current)) {
      wasDictatingRef.current = false;
      setMode('text');
    } else if (!dictationActive && text === prevText) {
      wasDictatingRef.current = false;
    }
  }, [dictationActive, mobile, mode, text]);

  const enterVoiceMode = React.useCallback(() => {
    areaRef.current?.blur();
    onCloseAttach?.();
    setMode('voice');
  }, [areaRef, onCloseAttach]);

  const enterTextMode = React.useCallback(() => {
    onCloseAttach?.();
    setMode('text');
    window.requestAnimationFrame(() => {
      areaRef.current?.focus();
    });
  }, [areaRef, onCloseAttach]);

  return {
    mode: mobile ? mode : 'text',
    enterVoiceMode,
    enterTextMode,
  };
}
