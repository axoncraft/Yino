import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ComposerActionBar } from '@yino/ui-core/components/conversation/ComposerActionBar';

function countMatches(html, needle) {
  return html.split(needle).length - 1;
}

function renderBar(overrides = {}) {
  const props = {
    compact: false,
    mobile: true,
    enabled: true,
    readOnly: false,
    hintVisible: false,
    hintText: '',
    model: 'deepseek',
    models: ['deepseek'],
    effort: 'medium',
    configBusy: false,
    configLocked: false,
    showStop: true,
    sendable: false,
    busy: false,
    commandRunning: false,
    hasContent: false,
    working: true,
    voiceAvailable: true,
    voicePhase: 'idle',
    voiceHolding: false,
    onToggleVoice: () => {},
    onPickAttachment: () => {},
    onInterrupt: () => {},
    onSubmit: () => {},
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(ComposerActionBar, props));
}

for (const mobile of [true, false]) {
  test(`composer 主按钮一键两用（mobile=${mobile}）：停止态、生成中输入态、生成中空输入态恒不并列停止与发送按钮`, () => {
    const stopState = renderBar({ mobile, compact: mobile ? false : true, showStop: true, working: true, hasContent: false });
    assert.equal(countMatches(stopState, 'aria-label="停止生成"'), 1);
    assert.equal(countMatches(stopState, 'aria-label="发送"'), 0);

    // 先生反馈的复现态：working=true、showStop=false、已有输入正文（旧代码会并列红色停止键与黑色发送键）。
    const typingState = renderBar({ mobile, compact: mobile ? false : true, showStop: false, working: true, hasContent: true, sendable: true });
    assert.equal(countMatches(typingState, 'aria-label="发送"'), 1);
    assert.equal(countMatches(typingState, 'aria-label="停止生成"'), 0);

    const nonInterruptibleWorking = renderBar({ mobile, compact: mobile ? false : true, showStop: false, working: true, hasContent: false, busy: true });
    assert.equal(countMatches(nonInterruptibleWorking, 'aria-label="停止生成"'), 0);
  });
}
