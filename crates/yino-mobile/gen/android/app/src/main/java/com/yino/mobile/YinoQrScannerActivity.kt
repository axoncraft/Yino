package com.yino.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.graphics.drawable.GradientDrawable
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 原生全屏二维码扫码器（Camera2 + ZXing 离线解码）：
 * 支持点击画面对焦、手电筒开关与系统 Photo Picker 相册选图识别。
 */
class YinoQrScannerActivity : AppCompatActivity() {
  companion object {
    private const val TAG = "YinoQrScanner"
    private const val REQ_CAMERA = 5301
    const val EXTRA_QR_VALUE = "qr_value"
  }

  private lateinit var textureView: TextureView
  private lateinit var torchBtn: TextView
  private var cameraDevice: CameraDevice? = null
  private var captureSession: CameraCaptureSession? = null
  private var previewBuilder: CaptureRequest.Builder? = null
  private var imageReader: ImageReader? = null
  private var bgThread: HandlerThread? = null
  private var bgHandler: Handler? = null
  private var torchOn = false
  private var lastAnalyzeMs = 0L
  private var yBuffer = ByteArray(0)
  private val decoded = AtomicBoolean(false)
  private val reader = MultiFormatReader().apply {
    setHints(
      mapOf(
        DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
        DecodeHintType.TRY_HARDER to true,
        DecodeHintType.ALSO_INVERTED to true,
      ),
    )
  }

  private val albumLauncher =
    registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
      if (uri != null) decodeAlbumUri(uri)
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT

    buildUi()
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
      != PackageManager.PERMISSION_GRANTED
    ) {
      ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
    }
  }

  private fun buildUi() {
    val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

    textureView = TextureView(this).apply {
      surfaceTextureListener = object : TextureView.SurfaceTextureListener {
        override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
          configurePreviewTransform(width, height)
          openCameraIfReady()
        }
        override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
          configurePreviewTransform(width, height)
        }
        override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean = true
        override fun onSurfaceTextureUpdated(surface: SurfaceTexture) {}
      }
      setOnClickListener { triggerFocus() }
    }
    root.addView(
      textureView,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      ),
    )

    val boxSize = (resources.displayMetrics.widthPixels * 0.68f).toInt().coerceIn(dp(200), dp(300))
    val scanFrame = View(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(18).toFloat()
        setColor(Color.TRANSPARENT)
        setStroke(dp(2), Color.argb(230, 255, 255, 255))
      }
    }
    root.addView(
      scanFrame,
      FrameLayout.LayoutParams(boxSize, boxSize, Gravity.CENTER),
    )

    val topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(12), dp(12), dp(12), dp(12))
    }
    topBar.addView(pillButton("关闭") { finish() })
    topBar.addView(
      TextView(this).apply {
        text = "扫描配对二维码"
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        gravity = Gravity.CENTER
      },
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )
    topBar.addView(View(this), LinearLayout.LayoutParams(dp(56), dp(44)))
    root.addView(
      topBar,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.TOP,
      ),
    )

    val bottomBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setPadding(dp(24), dp(16), dp(24), dp(24))
    }
    torchBtn = pillButton("打开手电筒") { toggleTorch() }
    bottomBar.addView(torchBtn)
    bottomBar.addView(View(this), LinearLayout.LayoutParams(dp(20), dp(1)))
    bottomBar.addView(
      pillButton("相册识别") {
        albumLauncher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
      },
    )
    root.addView(
      bottomBar,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM,
      ),
    )

    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      topBar.setPadding(dp(12) + bars.left, dp(12) + bars.top, dp(12) + bars.right, dp(12))
      bottomBar.setPadding(dp(24), dp(16), dp(24), dp(24) + bars.bottom)
      insets
    }

    setContentView(root)
  }

  private fun pillButton(label: String, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.CENTER
      minimumHeight = dp(44)
      setPadding(dp(18), 0, dp(18), 0)
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(22).toFloat()
        setColor(Color.argb(140, 20, 24, 32))
      }
      setOnClickListener { onClick() }
    }

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray,
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == REQ_CAMERA &&
      grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
    ) {
      openCameraIfReady()
    } else if (requestCode == REQ_CAMERA) {
      YinoNativeUi.showToast(this, "未授予相机权限，可使用下方相册识别")
    }
  }

  override fun onResume() {
    super.onResume()
    startBackgroundThread()
    if (textureView.isAvailable) {
      openCameraIfReady()
    }
  }

  override fun onPause() {
    closeCamera()
    stopBackgroundThread()
    super.onPause()
  }

  private fun startBackgroundThread() {
    if (bgThread != null) return
    val thread = HandlerThread("yino-qr-camera").apply { start() }
    bgThread = thread
    bgHandler = Handler(thread.looper)
  }

  private fun stopBackgroundThread() {
    bgThread?.quitSafely()
    runCatching { bgThread?.join(500) }
    bgThread = null
    bgHandler = null
  }

  @SuppressLint("MissingPermission")
  private fun openCameraIfReady() {
    if (cameraDevice != null || !textureView.isAvailable) return
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
      != PackageManager.PERMISSION_GRANTED
    ) return

    val manager = getSystemService(CAMERA_SERVICE) as? CameraManager ?: return
    val backId = manager.cameraIdList.firstOrNull { id ->
      val chars = manager.getCameraCharacteristics(id)
      chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
    } ?: manager.cameraIdList.firstOrNull() ?: return

    try {
      manager.openCamera(
        backId,
        object : CameraDevice.StateCallback() {
          override fun onOpened(camera: CameraDevice) {
            cameraDevice = camera
            startPreview(camera)
          }
          override fun onDisconnected(camera: CameraDevice) {
            camera.close()
            cameraDevice = null
          }
          override fun onError(camera: CameraDevice, error: Int) {
            camera.close()
            cameraDevice = null
            YinoNativeUi.showToast(this@YinoQrScannerActivity, "摄像头打开失败")
          }
        },
        bgHandler,
      )
    } catch (err: Exception) {
      Log.e(TAG, "openCamera failed", err)
    }
  }

  private fun configurePreviewTransform(viewWidth: Int, viewHeight: Int) {
    if (viewWidth <= 0 || viewHeight <= 0) return
    val bufferWidth = 720f
    val bufferHeight = 1280f
    val scale = maxOf(viewWidth / bufferWidth, viewHeight / bufferHeight)
    val scaledW = bufferWidth * scale
    val scaledH = bufferHeight * scale
    val matrix = Matrix().apply {
      setScale(scaledW / viewWidth, scaledH / viewHeight, viewWidth / 2f, viewHeight / 2f)
    }
    textureView.setTransform(matrix)
  }

  private fun startPreview(camera: CameraDevice) {
    val texture = textureView.surfaceTexture ?: return
    texture.setDefaultBufferSize(1280, 720)
    val previewSurface = Surface(texture)

    val imgReader = ImageReader.newInstance(640, 480, ImageFormat.YUV_420_888, 2).apply {
      setOnImageAvailableListener({ r ->
        val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
        try {
          if (decoded.get()) return@setOnImageAvailableListener
          val now = System.currentTimeMillis()
          if (now - lastAnalyzeMs < 150L) return@setOnImageAvailableListener
          lastAnalyzeMs = now
          val yPlane = img.planes[0]
          val buf = yPlane.buffer
          val needed = buf.remaining()
          if (yBuffer.size < needed) {
            yBuffer = ByteArray(needed)
          }
          buf.get(yBuffer, 0, needed)
          val cropSide = (minOf(img.width, img.height) * 0.72f).toInt().coerceAtLeast(120)
          val left = ((img.width - cropSide) / 2).coerceAtLeast(0)
          val top = ((img.height - cropSide) / 2).coerceAtLeast(0)
          val source = PlanarYUVLuminanceSource(
            yBuffer,
            yPlane.rowStride,
            img.height,
            left,
            top,
            cropSide,
            cropSide,
            false,
          )
          val result = runCatching {
            reader.decodeWithState(BinaryBitmap(HybridBinarizer(source)))
          }.getOrNull()
          reader.reset()
          val text = result?.text?.trim()
          if (!text.isNullOrEmpty()) {
            deliverResult(text)
          }
        } finally {
          img.close()
        }
      }, bgHandler)
    }
    imageReader = imgReader

    val builder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
      addTarget(previewSurface)
      addTarget(imgReader.surface)
      set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
    }
    previewBuilder = builder

    @Suppress("DEPRECATION")
    camera.createCaptureSession(
      listOf(previewSurface, imgReader.surface),
      object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(session: CameraCaptureSession) {
          captureSession = session
          runCatching { session.setRepeatingRequest(builder.build(), null, bgHandler) }
        }
        override fun onConfigureFailed(session: CameraCaptureSession) {
          YinoNativeUi.showToast(this@YinoQrScannerActivity, "相机预览初始化失败")
        }
      },
      bgHandler,
    )
  }

  private fun toggleTorch() {
    val builder = previewBuilder ?: return
    val session = captureSession ?: return
    torchOn = !torchOn
    torchBtn.text = if (torchOn) "关闭手电筒" else "打开手电筒"
    builder.set(
      CaptureRequest.FLASH_MODE,
      if (torchOn) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF,
    )
    runCatching { session.setRepeatingRequest(builder.build(), null, bgHandler) }
  }

  private fun triggerFocus() {
    val builder = previewBuilder ?: return
    val session = captureSession ?: return
    builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START)
    runCatching { session.capture(builder.build(), null, bgHandler) }
    builder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_IDLE)
  }

  private fun decodeAlbumUri(uri: Uri) {
    Thread({
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      runCatching {
        contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
      }
      var sampleSize = 1
      if (bounds.outWidth > 0 && bounds.outHeight > 0) {
        while (maxOf(bounds.outWidth / sampleSize, bounds.outHeight / sampleSize) > 2048) {
          sampleSize *= 2
        }
      }
      val opts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
      val bitmap = runCatching {
        contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
      }.getOrNull()
      if (bitmap == null) {
        YinoNativeUi.showToast(this, "无法读取所选图片")
        return@Thread
      }
      val w = bitmap.width
      val h = bitmap.height
      val pixels = IntArray(w * h)
      bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
      bitmap.recycle()
      val albumReader = MultiFormatReader().apply {
        setHints(
          mapOf(
            DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
            DecodeHintType.TRY_HARDER to true,
            DecodeHintType.ALSO_INVERTED to true,
          ),
        )
      }
      val text = runCatching {
        albumReader.decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(w, h, pixels))))?.text?.trim()
      }.getOrNull()
      if (!text.isNullOrEmpty()) {
        deliverResult(text)
      } else {
        YinoNativeUi.showToast(this, "未在所选图片中识别到二维码")
      }
    }, "yino-qr-album").start()
  }

  private fun deliverResult(value: String) {
    if (!decoded.compareAndSet(false, true)) return
    runOnUiThread {
      window.decorView.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
      setResult(Activity.RESULT_OK, Intent().putExtra(EXTRA_QR_VALUE, value))
      finish()
    }
  }

  private fun closeCamera() {
    captureSession?.close()
    captureSession = null
    cameraDevice?.close()
    cameraDevice = null
    imageReader?.close()
    imageReader = null
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
