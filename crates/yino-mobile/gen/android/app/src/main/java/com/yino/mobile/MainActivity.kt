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
        val snapshot = YinoNativeUi.NativeInsetsSnapshot(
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
        // 四边安全区与 IME 高度完全交由前端 CSS 变量单一管控，避免原生 padding 与前端 `--safe-*` 双重垫高。
        YinoNativeUi.updateNativeInsets(snapshot)
        dispatchNativeInsets(snapshot.toJsonString())
        insets
      }
      ViewCompat.requestApplyInsets(root)
      ViewCompat.setWindowInsetsAnimationCallback(
        root,
        object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
          override fun onProgress(
            insets: WindowInsetsCompat,
            runningAnimations: MutableList<WindowInsetsAnimationCompat>,
          ): WindowInsetsCompat {
            val density = resources.displayMetrics.density.coerceAtLeast(1f)
            val bars = insets.getInsets(
              WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val gestures = insets.getInsets(WindowInsetsCompat.Type.systemGestures())
            val isGestureNav = YinoNativeUi.isGestureNavigation(this@MainActivity) ||
              gestures.left > bars.left ||
              gestures.right > bars.right
            val decor = window?.decorView
            val rootWidthPx = when {
              decor != null && decor.width > 0 -> decor.width
              root.width > 0 -> root.width
              else -> resources.displayMetrics.widthPixels
            }
            val rootHeightPx = when {
              decor != null && decor.height > 0 -> decor.height
              root.height > 0 -> root.height
              else -> resources.displayMetrics.heightPixels
            }
            val snapshot = YinoNativeUi.NativeInsetsSnapshot(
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
            YinoNativeUi.updateNativeInsets(snapshot)
            dispatchNativeInsetsOnly(snapshot.toJsonString())
            return insets
          }

          override fun onEnd(animation: WindowInsetsAnimationCompat) {
            super.onEnd(animation)
            dispatchNativeInsets()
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

  private fun dispatchNativeInsetsOnly(insetsJson: String) {
    if (insetsJson == lastDispatchedInsetsJson) return
    lastDispatchedInsetsJson = insetsJson
    val webView = mainWebView ?: return
    webView.post {
      webView.evaluateJavascript(
        "(function(){ if (window.__yinoUpdateNativeInsets) { window.__yinoUpdateNativeInsets($insetsJson); } })()",
        null,
      )
    }
  }

  private fun dispatchNativeInsets(insetsJson: String? = YinoNativeUi.latestNativeInsetsJson()) {
    val webView = mainWebView ?: return
    val capsJson = YinoNativeUi.deviceCapabilities(this)
    val shouldPushInsetsOnly = insetsJson != null && !capsJson.contains("\"insets\":{")
    webView.post {
      val script = if (shouldPushInsetsOnly) {
        "(function(){ if (window.__yinoUpdateNativeInsets) { window.__yinoUpdateNativeInsets($insetsJson); } if (window.__yinoUpdateDeviceCapabilities) { window.__yinoUpdateDeviceCapabilities($capsJson); } })()"
      } else {
        "(function(){ if (window.__yinoUpdateDeviceCapabilities) { window.__yinoUpdateDeviceCapabilities($capsJson); } })()"
      }
      webView.evaluateJavascript(script, null)
    }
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
    webView.setBackgroundColor(android.graphics.Color.TRANSPARENT)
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
