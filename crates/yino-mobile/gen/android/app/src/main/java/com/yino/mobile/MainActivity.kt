package com.yino.mobile

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.GeolocationPermissions
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var mainWebView: WebView? = null
  private var lastDispatchedInsetsJson: String? = null
  private var lastCapsKey: String? = null
  private var lastSnapshot: YinoNativeUi.NativeInsetsSnapshot? = null
  private var lastWindowInsets: WindowInsetsCompat? = null
  private var insetsSeq = 0L
  private var imeTargetBottom = 0f
  private val activeImeAnimations = mutableSetOf<WindowInsetsAnimationCompat>()
  private var pendingOpenUpdate = false
  private var pendingPermissionRequest: PermissionRequest? = null
  private var customVideoView: View? = null
  private var customVideoCallback: WebChromeClient.CustomViewCallback? = null

  private val takePictureLauncher =
    registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
      YinoMediaPicker.onCameraResult(ok)
    }

  private val pickVisualMediaLauncher =
    registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(9)) { uris ->
      YinoMediaPicker.onUrisSelected(uris)
    }

  private val openDocumentsLauncher =
    registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
      YinoMediaPicker.onUrisSelected(uris)
    }

  private val qrScannerLauncher =
    registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
      val value = if (result.resultCode == RESULT_OK) {
        result.data?.getStringExtra(YinoQrScannerActivity.EXTRA_QR_VALUE)
      } else {
        null
      }
      YinoMediaPicker.onQrResult(value)
    }

  private val cameraPermissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      YinoMediaPicker.onCameraPermissionResult(granted)
    }

  companion object {
    private const val MEDIA_PERMISSION_REQ_CODE = 4201
    private const val NOTIFICATION_PERMISSION_REQ_CODE = 4202
    private const val PERMISSION_PREFS = "yino.permissions"
    private const val KEY_NOTIFICATION_ASKED = "notification_asked"
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    YinoNativeUi.setActiveActivity(this)
    YinoPushNativeBridge.setActivityContext(this)
    YinoMediaPicker.attachActivity(
      this,
      takePictureLauncher,
      pickVisualMediaLauncher,
      openDocumentsLauncher,
      qrScannerLauncher,
      cameraPermissionLauncher,
    )
    findViewById<View>(android.R.id.content)?.let { root ->
      ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
        lastWindowInsets = insets
        val density = resources.displayMetrics.density.coerceAtLeast(1f)
        imeTargetBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom / density
        if (activeImeAnimations.isNotEmpty()) {
          // IME 动画期间本回调携带的是终态目标值，若直接下发会让高度先跳到终态再被逐帧回调拉回。
          // 动画期间统一由 onProgress / onEnd 单一通道驱动，这里只缓存最终 insets 与目标值。
          return@setOnApplyWindowInsetsListener insets
        }
        val snapshot = buildInsetsSnapshot(insets, view)
        // 四边安全区与 IME 高度完全交由前端 CSS 变量单一管控，避免原生 padding 与前端 `--safe-*` 双重垫高。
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
              // 在 OnApplyWindowInsetsListener 之前登记 IME 动画，避免终态值抢跑泄露。
              activeImeAnimations.add(animation)
            }
          }

          override fun onStart(
            animation: WindowInsetsAnimationCompat,
            bounds: WindowInsetsAnimationCompat.BoundsCompat,
          ): WindowInsetsAnimationCompat.BoundsCompat {
            if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0) {
              activeImeAnimations.add(animation)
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
              // 同一次 IME 动画在 AndroidX 各实现里可能包装不同实例，按类型清理确保不会残留卡死监听器。
              activeImeAnimations.removeAll { it.typeMask and WindowInsetsCompat.Type.ime() != 0 }
            }
            if (activeImeAnimations.isEmpty()) {
              // 动画结束后强制推送一次精确终态，保证前端收敛到像素级终值。
              val finalInsets = ViewCompat.getRootWindowInsets(root) ?: lastWindowInsets
              if (finalInsets != null) {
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
            }
          }
        },
      )
    }
    cancelNotificationFromIntent(intent)
    val isOpenUpdate = intent?.dataString == "yino://open-update" ||
      intent?.getBooleanExtra("yino_open_update", false) == true
    if (isOpenUpdate) {
      pendingOpenUpdate = true
    } else {
      YinoDeepLinkBridge.record(intent?.dataString)
      YinoShareBridge.record(this, intent) { notifyNewIntent() }
    }
    maybeRequestNotificationPermission()

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          if (customVideoView != null) {
            hideCustomVideoView()
            return
          }
          val webView = mainWebView
          if (webView == null) {
            moveTaskToBack(true)
            return
          }
          webView.evaluateJavascript(
            "(function(){ return window.__yinoHandleBack ? window.__yinoHandleBack() : false; })()"
          ) { result ->
            if (result != "true") {
              moveTaskToBack(true)
            }
          }
        }
      },
    )
  }

  /**
   * 首次启动申请一次通知权限（Android 13+）。
   *
   * 只问一次：之后被拒绝由设置页提示用户去系统设置开启，不在每次启动重复弹窗。
   */
  private fun maybeRequestNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      return
    }
    if (YinoNotifier.hasPermission(this)) {
      return
    }
    val prefs = getSharedPreferences(PERMISSION_PREFS, MODE_PRIVATE)
    if (prefs.getBoolean(KEY_NOTIFICATION_ASKED, false)) {
      return
    }
    prefs.edit().putBoolean(KEY_NOTIFICATION_ASKED, true).apply()
    window.decorView.post {
      ActivityCompat.requestPermissions(
        this,
        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
        NOTIFICATION_PERMISSION_REQ_CODE,
      )
    }
  }

  private fun buildInsetsSnapshot(
    insets: WindowInsetsCompat,
    view: View,
  ): YinoNativeUi.NativeInsetsSnapshot {
    val density = resources.displayMetrics.density.coerceAtLeast(1f)
    val bars = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
    )
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
    val gestures = insets.getInsets(WindowInsetsCompat.Type.systemGestures())
    val isGestureNav = YinoNativeUi.isGestureNavigation(this) ||
      gestures.left > bars.left ||
      gestures.right > bars.right
    val decor = window?.decorView
    val rootWidthPx = when {
      decor != null && decor.width > 0 -> decor.width
      view.width > 0 -> view.width
      else -> resources.displayMetrics.widthPixels
    }
    val rootHeightPx = when {
      decor != null && decor.height > 0 -> decor.height
      view.height > 0 -> view.height
      else -> resources.displayMetrics.heightPixels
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

    // 非 IME 的安全区/手势/尺寸未变时不同步 deviceCapabilities，避免每帧触发能力监听与布局分级重算。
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
    val capsJson = if (pushCaps) YinoNativeUi.deviceCapabilities(this) else null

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
    // 直接在主线程调用（onProgress/onEnd 均在主线程），避免 webView.post 二次排队跨帧乱序。
    if (Looper.myLooper() == Looper.getMainLooper()) {
      webView.evaluateJavascript(script, null)
    } else {
      webView.post {
        webView.evaluateJavascript(script, null)
      }
    }
  }

  private fun dispatchNativeInsets() {
    val snapshot = lastSnapshot ?: run {
      val view = findViewById<View>(android.R.id.content) ?: return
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

  /** 将 WebView 与根窗口底色同步为不透明主题画布色，消除软键盘高度变化时的透明合成撕裂。 */
  fun applyThemeBackground(dark: Boolean) {
    val color = YinoNativeUi.canvasColorForTheme(dark)
    mainWebView?.setBackgroundColor(color)
    window?.decorView?.setBackgroundColor(color)
  }

  /**
   * 把 App 内的硬件音量键统一路由到媒体流。
   *
   * WebView 的 Web Audio 不会让 AudioService 把当前活跃流判定为 STREAM_MUSIC
   * （Chromium issue 429192），系统于是按「最近调整过的流」兜底，实测在 MagicOS 上
   * 会落到通话音量，媒体音量纹丝不动。这里直接接管：Yino 在前台时音量键只调媒体
   * 音量，并照常弹出系统媒体音量条，避免播报时越按越静音。
   */
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val direction = when (event.keyCode) {
      KeyEvent.KEYCODE_VOLUME_UP -> AudioManager.ADJUST_RAISE
      KeyEvent.KEYCODE_VOLUME_DOWN -> AudioManager.ADJUST_LOWER
      else -> return super.dispatchKeyEvent(event)
    }
    if (event.action == KeyEvent.ACTION_UP) {
      return true
    }
    if (event.action != KeyEvent.ACTION_DOWN) {
      return super.dispatchKeyEvent(event)
    }
    val manager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      ?: return super.dispatchKeyEvent(event)
    manager.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, AudioManager.FLAG_SHOW_UI)
    return true
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    findViewById<View>(android.R.id.content)?.let { root ->
      ViewCompat.requestApplyInsets(root)
    }
    dispatchNativeInsets()
  }

  override fun onResume() {
    super.onResume()
    YinoNativeUi.setActiveActivity(this)
    YinoPushNativeBridge.setActivityContext(this)
    YinoPushNativeBridge.setForeground(true)
    YinoPushController.onAppForegrounded(this)
    mainWebView?.evaluateJavascript(
      "(function(){ if (window.__yinoOnAppForeground) { window.__yinoOnAppForeground(); } })()",
      null,
    )
    if (pendingOpenUpdate) {
      pendingOpenUpdate = false
      mainWebView?.postDelayed({
        mainWebView?.evaluateJavascript(
          "(function(){ if (window.__yinoOnOpenUpdate) { window.__yinoOnOpenUpdate(); } })()",
          null,
        )
      }, 150L)
    }
  }

  override fun onStop() {
    if (!isChangingConfigurations) {
      mainWebView?.evaluateJavascript(
        "(function(){ if (window.__yinoOnAppBackground) { window.__yinoOnAppBackground(); } })()",
        null,
      )
    }
    super.onStop()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    cancelNotificationFromIntent(intent)
    val isOpenUpdate = intent.dataString == "yino://open-update" ||
      intent.getBooleanExtra("yino_open_update", false)
    if (isOpenUpdate) {
      mainWebView?.evaluateJavascript(
        "(function(){ if (window.__yinoOnOpenUpdate) { window.__yinoOnOpenUpdate(); } })()",
        null,
      )
      return
    }
    YinoDeepLinkBridge.record(intent.dataString)
    YinoShareBridge.record(this, intent) { notifyNewIntent() }
    notifyNewIntent()
  }

  private fun notifyNewIntent() {
    if (isFinishing || isDestroyed) return
    mainWebView?.evaluateJavascript(
      "(function(){ if (window.__yinoOnNewIntent) { window.__yinoOnNewIntent(); } })()",
      null,
    )
  }

  override fun onDestroy() {
    hideCustomVideoView()
    YinoMediaPicker.detachActivity(this)
    YinoNativeUi.clearActiveActivity(this)
    YinoPushNativeBridge.clearActivityContext(this)
    pendingPermissionRequest?.deny()
    pendingPermissionRequest = null
    super.onDestroy()
  }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == NOTIFICATION_PERMISSION_REQ_CODE) {
      if (YinoNotifier.hasPermission(this)) {
        YinoPushController.onAppForegrounded(this)
      }
      return
    }
    if (requestCode == YinoNativeUi.LOCATION_PERMISSION_REQ_CODE) {
      YinoNativeUi.onLocationPermissionResult()
      return
    }
    if (requestCode != MEDIA_PERMISSION_REQ_CODE) {
      return
    }
    val req = pendingPermissionRequest ?: return
    pendingPermissionRequest = null
    val allowed = mutableListOf<String>()
    for (res in req.resources) {
      val androidPerm = when (res) {
        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> Manifest.permission.RECORD_AUDIO
        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> Manifest.permission.CAMERA
        else -> null
      }
      if (androidPerm != null &&
        ContextCompat.checkSelfPermission(this, androidPerm) == PackageManager.PERMISSION_GRANTED
      ) {
        allowed.add(res)
      }
    }
    if (allowed.isNotEmpty()) {
      req.grant(allowed.toTypedArray())
    } else {
      req.deny()
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    mainWebView = webView
    val initialDark = when (AppCompatDelegate.getDefaultNightMode()) {
      AppCompatDelegate.MODE_NIGHT_YES -> true
      AppCompatDelegate.MODE_NIGHT_NO -> false
      else -> (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES
    }
    applyThemeBackground(initialDark)
    webView.overScrollMode = View.OVER_SCROLL_NEVER
    webView.isVerticalScrollBarEnabled = false
    webView.isHorizontalScrollBarEnabled = false
    webView.isHapticFeedbackEnabled = true
    webView.settings.setSupportZoom(false)
    webView.settings.builtInZoomControls = false
    webView.settings.displayZoomControls = false
    webView.settings.textZoom = 100
    webView.settings.mediaPlaybackRequiresUserGesture = false
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE

    val baseClient = webView.webChromeClient
    webView.webChromeClient = object : WebChromeClient() {
      override fun onPermissionRequest(request: PermissionRequest?) {
        if (request == null) return
        val originHost = request.origin?.host
        if (originHost != "tauri.localhost" && originHost != "localhost") {
          request.deny()
          return
        }
        val allowResources = request.resources.filter {
          it == PermissionRequest.RESOURCE_AUDIO_CAPTURE ||
            it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
        }
        if (allowResources.isEmpty()) {
          request.deny()
          return
        }
        val needed = mutableListOf<String>()
        for (res in allowResources) {
          when (res) {
            PermissionRequest.RESOURCE_AUDIO_CAPTURE -> needed.add(Manifest.permission.RECORD_AUDIO)
            PermissionRequest.RESOURCE_VIDEO_CAPTURE -> needed.add(Manifest.permission.CAMERA)
          }
        }
        val missing = needed.filter {
          ContextCompat.checkSelfPermission(this@MainActivity, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
          request.grant(allowResources.toTypedArray())
        } else {
          pendingPermissionRequest?.deny()
          pendingPermissionRequest = request
          ActivityCompat.requestPermissions(
            this@MainActivity,
            missing.toTypedArray(),
            MEDIA_PERMISSION_REQ_CODE,
          )
        }
      }

      override fun onPermissionRequestCanceled(request: PermissionRequest?) {
        if (pendingPermissionRequest === request) {
          pendingPermissionRequest = null
        }
        baseClient?.onPermissionRequestCanceled(request)
      }

      override fun onShowFileChooser(
        view: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: FileChooserParams?,
      ): Boolean {
        return baseClient?.onShowFileChooser(view, filePathCallback, fileChooserParams)
          ?: super.onShowFileChooser(view, filePathCallback, fileChooserParams)
      }

      override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
        return baseClient?.onConsoleMessage(consoleMessage)
          ?: super.onConsoleMessage(consoleMessage)
      }

      override fun onProgressChanged(view: WebView?, newProgress: Int) {
        baseClient?.onProgressChanged(view, newProgress)
      }

      override fun onReceivedTitle(view: WebView?, title: String?) {
        baseClient?.onReceivedTitle(view, title)
      }

      override fun onGeolocationPermissionsShowPrompt(
        origin: String?,
        callback: GeolocationPermissions.Callback?,
      ) {
        if (baseClient != null) {
          baseClient.onGeolocationPermissionsShowPrompt(origin, callback)
        } else {
          super.onGeolocationPermissionsShowPrompt(origin, callback)
        }
      }

      override fun onJsAlert(
        view: WebView?,
        url: String?,
        message: String?,
        result: JsResult?,
      ): Boolean {
        return baseClient?.onJsAlert(view, url, message, result)
          ?: super.onJsAlert(view, url, message, result)
      }

      override fun onJsConfirm(
        view: WebView?,
        url: String?,
        message: String?,
        result: JsResult?,
      ): Boolean {
        return baseClient?.onJsConfirm(view, url, message, result)
          ?: super.onJsConfirm(view, url, message, result)
      }

      override fun onJsPrompt(
        view: WebView?,
        url: String?,
        message: String?,
        defaultValue: String?,
        result: JsPromptResult?,
      ): Boolean {
        return baseClient?.onJsPrompt(view, url, message, defaultValue, result)
          ?: super.onJsPrompt(view, url, message, defaultValue, result)
      }

      override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
        if (view == null) return
        if (customVideoView != null) {
          callback?.onCustomViewHidden()
          return
        }
        customVideoView = view
        customVideoCallback = callback
        val decor = window?.decorView as? ViewGroup ?: return
        decor.addView(
          view,
          FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
          ),
        )
        mainWebView?.visibility = View.INVISIBLE
        window?.let { win ->
          val controller = WindowInsetsControllerCompat(win, win.decorView)
          controller.hide(WindowInsetsCompat.Type.systemBars())
          controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
      }

      override fun onHideCustomView() {
        hideCustomVideoView()
      }
    }

    if (BuildConfig.DEBUG) {
      WebView.setWebContentsDebuggingEnabled(true)
    }
    dispatchNativeInsets()
  }

  private fun hideCustomVideoView() {
    val view = customVideoView ?: return
    val decor = window?.decorView as? ViewGroup
    decor?.removeView(view)
    customVideoView = null
    mainWebView?.visibility = View.VISIBLE
    customVideoCallback?.onCustomViewHidden()
    customVideoCallback = null
    window?.let { win ->
      WindowInsetsControllerCompat(win, win.decorView).show(WindowInsetsCompat.Type.systemBars())
    }
  }

  private fun cancelNotificationFromIntent(target: Intent?) {
    val nid = target?.getIntExtra("yino_cancel_notification_id", 0) ?: 0
    if (nid != 0) {
      runCatching { NotificationManagerCompat.from(this).cancel(nid) }
    }
  }
}
