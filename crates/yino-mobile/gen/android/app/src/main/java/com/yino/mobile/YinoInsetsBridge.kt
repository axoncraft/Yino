package com.yino.mobile

import android.os.Handler
import android.os.Looper
import android.view.View
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Android WindowInsets 与 IME 逐帧动画桥接器。
 *
 * 从 `MainActivity` 拆出以保持单文件简洁，并在以下两处做兜底保护：
 * - 600ms 看门狗：若系统取消了 `onPrepare` 却未派发 `onEnd`，自动清理动画状态并下发终态；
 * - 根滚动锁定：抑制 Blink `ScrollFocusedEditableNodeIntoView` 在 `adjustResize` 瞬间把 WebView 整体上推。
 */
internal class YinoInsetsBridge(private val activity: AppCompatActivity) {
  private var mainWebView: WebView? = null
  private var lastDispatchedInsetsJson: String? = null
  private var lastCapsKey: String? = null
  private var lastSnapshot: YinoNativeUi.NativeInsetsSnapshot? = null
  private var lastWindowInsets: WindowInsetsCompat? = null
  private var insetsSeq = 0L
  private var imeTargetBottom = 0f
  private val activeImeAnimations = mutableSetOf<WindowInsetsAnimationCompat>()
  private val mainHandler = Handler(Looper.getMainLooper())
  private var watchdogRunnable: Runnable? = null

  companion object {
    private const val IME_WATCHDOG_MS = 600L
  }

  fun attachRoot(root: View) {
    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      lastWindowInsets = insets
      val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
      imeTargetBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom / density
      if (activeImeAnimations.isNotEmpty()) {
        // IME 动画期间本回调携带的是终态目标值，若直接下发会让高度先跳到终态再被逐帧回调拉回。
        return@setOnApplyWindowInsetsListener insets
      }
      val snapshot = buildInsetsSnapshot(insets, view)
      pushInsetsSnapshot(snapshot, imeAnimating = false, targetBottom = snapshot.imeBottom)
      insets
    }
    ViewCompat.requestApplyInsets(root)
    ViewCompat.setWindowInsetsAnimationCallback(
      root,
      object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
        override fun onPrepare(animation: WindowInsetsAnimationCompat) {
          super.onPrepare(animation)
          if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) {
            activeImeAnimations.add(animation)
            armWatchdog(root)
          }
        }

        override fun onStart(
          animation: WindowInsetsAnimationCompat,
          bounds: WindowInsetsAnimationCompat.BoundsCompat,
        ): WindowInsetsAnimationCompat.BoundsCompat {
          if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) {
            activeImeAnimations.add(animation)
            armWatchdog(root)
          }
          return super.onStart(animation, bounds)
        }

        override fun onProgress(
          insets: WindowInsetsCompat,
          runningAnimations: MutableList<WindowInsetsAnimationCompat>,
        ): WindowInsetsCompat {
          lastWindowInsets = insets
          val animatingIme = activeImeAnimations.isNotEmpty() ||
            runningAnimations.any { it.typeMask and WindowInsetsCompat.Type.ime() != 0 }
          if (animatingIme) {
            armWatchdog(root)
            clampWebViewScroll()
            pushInsetsSnapshot(
              buildInsetsSnapshot(insets, root),
              imeAnimating = true,
              targetBottom = imeTargetBottom,
            )
          }
          return insets
        }

        override fun onEnd(animation: WindowInsetsAnimationCompat) {
          super.onEnd(animation)
          if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) {
            activeImeAnimations.removeAll { it.typeMask and WindowInsetsCompat.Type.ime() != 0 }
          }
          if (activeImeAnimations.isEmpty()) {
            cancelWatchdog()
            clampWebViewScroll()
            flushSettledInsets(root)
          }
        }
      },
    )
  }

  fun attachWebView(webView: WebView) {
    mainWebView = webView
    webView.setOnScrollChangeListener { v, scrollX, scrollY, _, _ ->
      if (scrollX != 0 || scrollY != 0) {
        v.scrollTo(0, 0)
      }
    }
    dispatchNativeInsets()
  }

  fun dispatchNativeInsets() {
    val snapshot = lastSnapshot ?: run {
      val view = activity.findViewById<View>(android.R.id.content) ?: return
      val insets = ViewCompat.getRootWindowInsets(view) ?: return
      buildInsetsSnapshot(insets, view)
    }
    pushInsetsSnapshot(
      snapshot,
      imeAnimating = activeImeAnimations.isNotEmpty(),
      targetBottom = imeTargetBottom,
      force = true,
    )
  }

  fun destroy() {
    cancelWatchdog()
    mainWebView = null
    activeImeAnimations.clear()
  }

  private fun clampWebViewScroll() {
    val wv = mainWebView ?: return
    if (Looper.myLooper() == Looper.getMainLooper()) {
      if (wv.scrollX != 0 || wv.scrollY != 0) wv.scrollTo(0, 0)
    } else {
      wv.post {
        if (wv.scrollX != 0 || wv.scrollY != 0) wv.scrollTo(0, 0)
      }
    }
  }

  private fun armWatchdog(root: View) {
    cancelWatchdog()
    val runnable = Runnable {
      watchdogRunnable = null
      if (activeImeAnimations.isNotEmpty()) {
        activeImeAnimations.clear()
        clampWebViewScroll()
        flushSettledInsets(root)
      }
    }
    watchdogRunnable = runnable
    mainHandler.postDelayed(runnable, IME_WATCHDOG_MS)
  }

  private fun cancelWatchdog() {
    watchdogRunnable?.let { mainHandler.removeCallbacks(it) }
    watchdogRunnable = null
  }

  private fun flushSettledInsets(root: View) {
    val finalInsets = ViewCompat.getRootWindowInsets(root) ?: lastWindowInsets ?: return
    lastWindowInsets = finalInsets
    val finalSnapshot = buildInsetsSnapshot(finalInsets, root)
    imeTargetBottom = finalSnapshot.imeBottom
    pushInsetsSnapshot(
      finalSnapshot,
      imeAnimating = false,
      targetBottom = finalSnapshot.imeBottom,
      force = true,
    )
  }

  private fun buildInsetsSnapshot(
    insets: WindowInsetsCompat,
    view: View,
  ): YinoNativeUi.NativeInsetsSnapshot {
    val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
    val bars = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
    )
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
    val gestures = insets.getInsets(WindowInsetsCompat.Type.systemGestures())
    val isGestureNav = YinoNativeUi.isGestureNavigation(activity) ||
      gestures.left > bars.left ||
      gestures.right > bars.right
    val decor = activity.window?.decorView
    val rootWidthPx = when {
      decor != null && decor.width > 0 -> decor.width
      view.width > 0 -> view.width
      else -> activity.resources.displayMetrics.widthPixels
    }
    val rootHeightPx = when {
      decor != null && decor.height > 0 -> decor.height
      view.height > 0 -> view.height
      else -> activity.resources.displayMetrics.heightPixels
    }
    val cornerRadiusPx = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
      val platformInsets = insets.toWindowInsets()
      val positions = intArrayOf(
        android.view.RoundedCorner.POSITION_TOP_LEFT,
        android.view.RoundedCorner.POSITION_TOP_RIGHT,
        android.view.RoundedCorner.POSITION_BOTTOM_LEFT,
        android.view.RoundedCorner.POSITION_BOTTOM_RIGHT,
      )
      positions.maxOfOrNull { pos -> platformInsets?.getRoundedCorner(pos)?.radius ?: 0 } ?: 0
    } else {
      0
    }
    return YinoNativeUi.NativeInsetsSnapshot(
      safeTop = bars.top / density,
      safeRight = bars.right / density,
      safeBottom = bars.bottom / density,
      safeLeft = bars.left / density,
      imeBottom = ime.bottom / density,
      gestureLeft = gestures.left / density,
      gestureRight = gestures.right / density,
      navMode = if (isGestureNav) "gesture" else "buttons",
      rootWidth = rootWidthPx / density,
      rootHeight = rootHeightPx / density,
      cornerRadius = cornerRadiusPx / density,
    )
  }

  private fun pushInsetsSnapshot(
    snapshot: YinoNativeUi.NativeInsetsSnapshot,
    imeAnimating: Boolean,
    targetBottom: Float = snapshot.imeBottom,
    force: Boolean = false,
  ) {
    val coreJson = snapshot.toJsonString()
    val dedupKey = "$coreJson|$imeAnimating|$targetBottom"
    if (!force && dedupKey == lastDispatchedInsetsJson) return
    lastDispatchedInsetsJson = dedupKey
    lastSnapshot = snapshot
    YinoNativeUi.updateNativeInsets(snapshot)

    val webView = mainWebView ?: return
    insetsSeq += 1L
    val insetsJson = snapshot.toJsonString(
      seq = insetsSeq,
      imeAnimating = imeAnimating,
      imeTargetBottom = targetBottom,
    )

    val capsKey = listOf(
      snapshot.safeTop,
      snapshot.safeRight,
      snapshot.safeBottom,
      snapshot.safeLeft,
      snapshot.gestureLeft,
      snapshot.gestureRight,
      snapshot.navMode,
      snapshot.rootWidth,
      snapshot.rootHeight,
    ).joinToString("|")
    val pushCaps = capsKey != lastCapsKey
    if (pushCaps) lastCapsKey = capsKey
    val capsJson = if (pushCaps) YinoNativeUi.deviceCapabilities(activity) else null

    val script = buildString {
      append("(function(){if (window.__yinoUpdateNativeInsets) { window.__yinoUpdateNativeInsets(")
      append(insetsJson)
      append("); }")
      if (capsJson != null) {
        append("if (window.__yinoUpdateDeviceCapabilities) { window.__yinoUpdateDeviceCapabilities(")
        append(capsJson)
        append("); }")
      }
      append("})()")
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      webView.evaluateJavascript(script, null)
    } else {
      webView.post {
        webView.evaluateJavascript(script, null)
      }
    }
  }
}
