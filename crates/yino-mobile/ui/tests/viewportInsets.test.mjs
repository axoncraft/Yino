import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeKeyboardInset,
  interpolateImeEase,
  isImeComposingKey,
  resolveEffectiveKeyboardInset,
  resolveEffectiveSafeBottomValue,
  resolveImeAnimationStep,
  resolveImeTweenDuration,
  resolveViewportOffsetTop,
} from '../src/layout/useViewportInsets.ts';

test('软键盘抬起超过阈值时计算底部避让高度，微小变化返回 0', () => {
  assert.equal(computeKeyboardInset(900, 580, 0), 320);
  assert.equal(computeKeyboardInset(900, 620, 20), 260);
  assert.equal(computeKeyboardInset(900, 870, 0), 0);
  assert.equal(computeKeyboardInset(Number.NaN, 500, 0), 0);
});

test('Android adjustResize 已压缩 WebView 时不再重复垫高，同时标记 keyboardVisible', () => {
  const res = resolveEffectiveKeyboardInset({
    windowInnerHeight: 605,
    viewportHeight: 605,
    viewportOffsetTop: 0,
    nativeImeBottom: 310,
    nativeRootHeight: 915,
  });
  assert.equal(res.keyboardInset, 0);
  assert.equal(res.nativeExtra, 0);
  assert.equal(res.keyboardVisible, true);
});

test('Android 未压缩 WebView（Edge-to-Edge 重叠 IME）时按原生 IME 高度扣除', () => {
  const res = resolveEffectiveKeyboardInset({
    windowInnerHeight: 915,
    viewportHeight: 915,
    viewportOffsetTop: 0,
    nativeImeBottom: 320,
    nativeRootHeight: 915,
  });
  assert.equal(res.keyboardInset, 320);
  assert.equal(res.nativeExtra, 320);
  assert.equal(res.keyboardVisible, true);
});

test('浏览器 visualViewport 压缩场景正常输出键盘避让值，收起后全部归零', () => {
  const opened = resolveEffectiveKeyboardInset({
    windowInnerHeight: 852,
    viewportHeight: 540,
    viewportOffsetTop: 0,
    nativeImeBottom: 0,
    nativeRootHeight: 0,
  });
  assert.equal(opened.keyboardInset, 312);
  assert.equal(opened.nativeExtra, 0);
  assert.equal(opened.keyboardVisible, true);

  const closed = resolveEffectiveKeyboardInset({
    windowInnerHeight: 852,
    viewportHeight: 852,
    viewportOffsetTop: 0,
    nativeImeBottom: 24,
    nativeRootHeight: 852,
  });
  assert.equal(closed.keyboardInset, 0);
  assert.equal(closed.nativeExtra, 0);
  assert.equal(closed.keyboardVisible, false);
});

test('中文等 IME 组词按键判定不受误伤', () => {
  assert.equal(isImeComposingKey({ isComposing: true }), true);
  assert.equal(isImeComposingKey({ nativeEvent: { isComposing: true } }), true);
  assert.equal(isImeComposingKey({ keyCode: 229 }), true);
  assert.equal(isImeComposingKey({ isComposing: false, keyCode: 13 }), false);
});

test('未压缩基准高与键盘顶 min 约束：Edge-to-Edge 减键盘高，adjustResize 压缩 WebView 时绝不二次扣减', () => {
  const overlapOpen = resolveEffectiveKeyboardInset({
    windowInnerHeight: 800,
    viewportHeight: 800,
    nativeImeBottom: 264,
    nativeRootHeight: 800,
    baselineInnerHeight: 800,
  });
  assert.equal(overlapOpen.appViewportHeight, 536);
  assert.equal(overlapOpen.nativeExtra, 264);
  assert.equal(overlapOpen.keyboardInset, 264);
  assert.equal(overlapOpen.keyboardVisible, true);

  // 回归守卫（先生 MagicOS 真机截图像素实证）：窗口已压到键盘顶（innerHeight=vv.height=605），
  // 但原生 ime().bottom 仍上报完整键盘高 310；旧公式与 decor.height 推键盘顶都会再扣 310 得到 295px，
  // 造成 #root（overflow: clip）把消息流硬切在 H-2K、输入坞整体裁出可视区、下方留出恰好一个键盘高的空白。
  const resizedBoth = resolveEffectiveKeyboardInset({
    windowInnerHeight: 605,
    viewportHeight: 605,
    nativeImeBottom: 310,
    nativeRootHeight: 605,
    baselineInnerHeight: 915,
  });
  assert.equal(resizedBoth.appViewportHeight, 605);
  assert.equal(resizedBoth.nativeExtra, 0);
  assert.equal(resizedBoth.keyboardInset, 0);
  assert.equal(resizedBoth.keyboardVisible, true);

  // 性质守卫：adjustResize 压缩与 imeBottom 变化任意错位时序下，开键盘 avh 单调不增且终态精确等于键盘顶。
  for (const lag of [-3, 0, 3]) {
    let prev = 915;
    for (let step = 0; step <= 20; step += 1) {
      const ime = (310 * step) / 20;
      const resized = Math.min(915, Math.max(605, 915 - 310 * Math.max(0, Math.min(20, step + lag)) / 20));
      const res = resolveEffectiveKeyboardInset({
        windowInnerHeight: resized,
        viewportHeight: resized,
        nativeImeBottom: ime,
        baselineInnerHeight: 915,
      });
      assert.ok(res.appViewportHeight <= prev + 1e-6, `开键盘 avh 不得回跳: step=${step}, lag=${lag}`);
      assert.ok(res.appViewportHeight >= 605 - 1e-6 && res.appViewportHeight <= 915);
      prev = res.appViewportHeight;
    }
    assert.equal(prev, 605);
  }

  // 视觉视口已先压缩到 700 时，取两者较小值，绝不超出当前可见视口。
  const vvAlreadySmaller = resolveEffectiveKeyboardInset({
    windowInnerHeight: 800,
    viewportHeight: 700,
    nativeImeBottom: 60,
    nativeRootHeight: 800,
    baselineInnerHeight: 800,
  });
  assert.equal(vvAlreadySmaller.appViewportHeight, 700);
  assert.equal(vvAlreadySmaller.nativeExtra, 0);
});

test('键盘收起全程无 48px 阈值悬崖：末段逐像素连续收敛到全高与 keyboardVisible=false', () => {
  const steps = [264, 200, 120, 80, 60, 50, 49, 48, 47, 40, 30, 20, 10, 3, 0.5, 0];
  let prevHeight = 0;
  let prevVisible = true;
  let flips = 0;
  for (const overlap of steps) {
    const res = resolveEffectiveKeyboardInset({
      windowInnerHeight: 800,
      viewportHeight: 800,
      nativeImeBottom: overlap,
      nativeRootHeight: 800,
      baselineInnerHeight: 800,
    });
    if (res.keyboardVisible !== prevVisible) {
      flips += 1;
      prevVisible = res.keyboardVisible;
    }
    assert.ok(res.appViewportHeight >= prevHeight, `高度不得回退: ${overlap}`);
    assert.ok(Math.abs(res.appViewportHeight - (800 - overlap)) <= 0.05);
    prevHeight = res.appViewportHeight;
  }
  assert.equal(flips, 1);
  assert.equal(prevVisible, false);
  assert.equal(prevHeight, 800);

  // 49px -> 47px 跨界步长只变 2px，不再出现从 751px 直跳 800px 的 49px 悬崖。
  const h49 = resolveEffectiveKeyboardInset({
    windowInnerHeight: 800, viewportHeight: 800, nativeImeBottom: 49, baselineInnerHeight: 800,
  }).appViewportHeight;
  const h47 = resolveEffectiveKeyboardInset({
    windowInnerHeight: 800, viewportHeight: 800, nativeImeBottom: 47, baselineInnerHeight: 800,
  }).appViewportHeight;
  assert.equal(Math.round((h47 - h49) * 10) / 10, 2);
});

test('缓出补间与补间时长：端点精确、严格单调、绝不超调', () => {
  assert.equal(resolveImeTweenDuration(0), 0);
  assert.equal(resolveImeTweenDuration(0.01), 0);
  assert.equal(resolveImeTweenDuration(1), 90);
  assert.equal(resolveImeTweenDuration(264), 198);
  assert.equal(resolveImeTweenDuration(1000), 200);

  for (const [from, to] of [[0, 264], [264, 0]]) {
    assert.equal(interpolateImeEase(from, to, 0, 180), from);
    assert.equal(interpolateImeEase(from, to, -5, 180), from);
    assert.equal(interpolateImeEase(from, to, 180, 180), to);
    assert.equal(interpolateImeEase(from, to, 500, 180), to);
    let prev = from;
    for (let ms = 5; ms <= 180; ms += 5) {
      const v = interpolateImeEase(from, to, ms, 180);
      if (to > from) assert.ok(v >= prev && v <= to);
      else assert.ok(v <= prev && v >= to);
      prev = v;
    }
  }
});

test('底部安全区随遮挡深度平滑过渡，输入坞视觉底边位置严格单调无跳变', () => {
  assert.equal(
    resolveEffectiveSafeBottomValue({ displayedOverlap: 0, peakOverlap: 264, keyboardOpen: false, safeBottomPx: 24 }),
    'var(--safe-bottom)',
  );
  assert.equal(
    resolveEffectiveSafeBottomValue({ displayedOverlap: 264, peakOverlap: 264, keyboardOpen: true, safeBottomPx: 24 }),
    '0px',
  );

  const n = 40;
  const ys = [];
  for (let i = 0; i <= n; i += 1) {
    const displayedOverlap = 264 - (264 * i) / n;
    const esb = resolveEffectiveSafeBottomValue({
      displayedOverlap,
      peakOverlap: 264,
      keyboardOpen: false,
      safeBottomPx: 24,
    });
    const esbPx = esb === 'var(--safe-bottom)' ? 24 : Number.parseFloat(esb);
    const avh = 800 - displayedOverlap;
    ys.push(avh - esbPx);
  }
  for (let i = 1; i < ys.length; i += 1) {
    const step = ys[i] - ys[i - 1];
    assert.ok(step > 0, `输入坞底边不得倒退: step=${step}`);
    assert.ok(Math.abs(step - 6) < 0.05, `输入坞底边步长须均匀线性: step=${step}`);
  }
  assert.equal(Math.round(ys[ys.length - 1]), 776);
});

test('IME 动画决策器：收起仅触发一次高度展开，后续帧零高度变更纯 GPU 滑行', () => {
  const firstClose = resolveImeAnimationStep({
    imeBottom: 264,
    imeTargetBottom: 0,
    safeBottom: 24,
    windowInnerHeight: 915,
    viewportHeight: 915,
    baselineInnerHeight: 915,
    committedHeight: 605,
    peakImePx: 310,
    closeLayoutExpanded: false,
  });
  assert.equal(firstClose.direction, 'closing');
  assert.equal(firstClose.nextHeightPx, 915);
  assert.equal(firstClose.shouldNotifyBeforeLayout, true);
  assert.equal(firstClose.nextCloseLayoutExpanded, true);
  assert.equal(firstClose.glideOffsetPx, 240);

  const midClose = resolveImeAnimationStep({
    imeBottom: 120,
    imeTargetBottom: 0,
    safeBottom: 24,
    windowInnerHeight: 915,
    viewportHeight: 915,
    baselineInnerHeight: 915,
    committedHeight: 915,
    peakImePx: 310,
    closeLayoutExpanded: true,
  });
  assert.equal(midClose.nextHeightPx, null);
  assert.equal(midClose.shouldNotifyBeforeLayout, false);
  assert.equal(midClose.glideOffsetPx, 96);
});

test('IME 动画决策器：开键盘区分 adjustResize 与纯 Edge-to-Edge', () => {
  const adjusted = resolveImeAnimationStep({
    imeBottom: 200,
    imeTargetBottom: 310,
    safeBottom: 24,
    windowInnerHeight: 605,
    viewportHeight: 605,
    baselineInnerHeight: 915,
    committedHeight: 915,
    peakImePx: 0,
    closeLayoutExpanded: false,
  });
  assert.equal(adjusted.direction, 'opening');
  assert.equal(adjusted.nextHeightPx, 605);
  assert.equal(adjusted.glideOffsetPx, 0);

  const edgeToEdge = resolveImeAnimationStep({
    imeBottom: 200,
    imeTargetBottom: 310,
    safeBottom: 24,
    windowInnerHeight: 915,
    viewportHeight: 915,
    baselineInnerHeight: 915,
    committedHeight: 915,
    peakImePx: 0,
    closeLayoutExpanded: false,
  });
  assert.equal(edgeToEdge.direction, 'opening');
  assert.equal(edgeToEdge.nextHeightPx, null);
  assert.equal(edgeToEdge.glideOffsetPx, 176);

  const vvShrunkOnly = resolveImeAnimationStep({
    imeBottom: 200,
    imeTargetBottom: 310,
    safeBottom: 24,
    windowInnerHeight: 915,
    viewportHeight: 605,
    baselineInnerHeight: 915,
    committedHeight: 915,
    peakImePx: 0,
    closeLayoutExpanded: false,
  });
  assert.equal(vvShrunkOnly.direction, 'opening');
  assert.equal(vvShrunkOnly.nextHeightPx, 605);
  assert.equal(vvShrunkOnly.glideOffsetPx, 0);
});

test('visualViewport.offsetTop 补偿夹取与异常值防御', () => {
  assert.equal(resolveViewportOffsetTop(915, 605, 0, 605), 0);
  assert.equal(resolveViewportOffsetTop(915, 605, 0.4, 605), 0);
  assert.equal(resolveViewportOffsetTop(915, 605, Number.NaN, 605), 0);
  assert.equal(resolveViewportOffsetTop(915, 605, 120.46, 605), 120.5);
  assert.equal(resolveViewportOffsetTop(915, 605, 500, 605), 310);
});
