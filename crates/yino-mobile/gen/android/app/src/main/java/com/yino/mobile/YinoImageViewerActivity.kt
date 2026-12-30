package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.PointF
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.Log
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import org.json.JSONArray
import java.io.File
import kotlin.math.abs

/**
 * 原生全屏看图器：支持捏合缩放（1x-5x）、双击放大、单击显隐顶栏、左右滑翻页、
 * 下拉跟手缩小退出、保存相册、系统分享、用其他应用打开与离线 ZXing 二维码识别。
 */
class YinoImageViewerActivity : AppCompatActivity() {
  companion object {
    private const val TAG = "YinoImageViewer"
    private const val EXTRA_ITEMS_JSON = "items_json"
    private const val EXTRA_INITIAL_INDEX = "initial_index"

    fun launch(context: Context, itemsJson: String, initialIndex: Int): Boolean {
      return try {
        val intent = Intent(context, YinoImageViewerActivity::class.java).apply {
          putExtra(EXTRA_ITEMS_JSON, itemsJson)
          putExtra(EXTRA_INITIAL_INDEX, initialIndex)
          if (context !is Activity) {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        }
        context.startActivity(intent)
        true
      } catch (err: Exception) {
        Log.e(TAG, "launch failed", err)
        false
      }
    }
  }

  private data class ViewerItem(val localPath: String, val title: String)

  private val items = mutableListOf<ViewerItem>()
  private var currentIndex = 0
  private var currentBitmap: Bitmap? = null
  private var loadGeneration = 0L
  private var barsVisible = true

  private lateinit var rootLayout: FrameLayout
  private lateinit var imageView: ZoomableImageView
  private lateinit var topBar: LinearLayout
  private lateinit var counterView: TextView
  private lateinit var titleView: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT

    parseItems(intent.getStringExtra(EXTRA_ITEMS_JSON))
    if (items.isEmpty()) {
      finish()
      return
    }
    currentIndex = intent.getIntExtra(EXTRA_INITIAL_INDEX, 0).coerceIn(0, items.lastIndex)

    buildUi()
    renderCurrent()
  }

  private fun parseItems(json: String?) {
    if (json.isNullOrBlank()) return
    runCatching {
      val arr = JSONArray(json)
      for (index in 0 until arr.length()) {
        val obj = arr.optJSONObject(index) ?: continue
        val path = obj.optString("localPath").trim()
        if (path.isNotEmpty() && File(path).isFile) {
          val rawTitle = if (obj.isNull("title")) "" else obj.optString("title", "").trim()
          val title = rawTitle.ifEmpty { File(path).name }
          items.add(ViewerItem(path, title))
        }
      }
    }
  }

  private fun buildUi() {
    rootLayout = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }

    imageView = ZoomableImageView(this).apply {
      onSingleTap = { toggleBars() }
      onSwipeNext = {
        if (currentIndex < items.lastIndex) {
          currentIndex += 1
          renderCurrent()
        }
      }
      onSwipePrev = {
        if (currentIndex > 0) {
          currentIndex -= 1
          renderCurrent()
        }
      }
      onPullDismiss = { finish() }
      onPullProgress = { fraction ->
        val alpha = (1f - fraction * 0.7f).coerceIn(0.25f, 1f)
        rootLayout.background?.alpha = (alpha * 255).toInt()
      }
    }
    rootLayout.addView(
      imageView,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      ),
    )

    topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(12), dp(10), dp(12), dp(10))
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.argb(185, 0, 0, 0), Color.TRANSPARENT),
      )
    }

    val closeBtn = toolbarTextButton("关闭") { finish() }
    topBar.addView(closeBtn)

    val centerCol = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
    }
    counterView = TextView(this).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      gravity = Gravity.CENTER
    }
    titleView = TextView(this).apply {
      setTextColor(Color.argb(200, 255, 255, 255))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      gravity = Gravity.CENTER
      maxLines = 1
    }
    centerCol.addView(counterView)
    centerCol.addView(titleView)
    topBar.addView(
      centerCol,
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )

    topBar.addView(toolbarTextButton("保存") { saveCurrentToAlbum() })
    topBar.addView(toolbarTextButton("分享") { shareCurrent() })
    topBar.addView(toolbarTextButton("更多") { openMoreMenu() })

    rootLayout.addView(
      topBar,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.TOP,
      ),
    )

    ViewCompat.setOnApplyWindowInsetsListener(rootLayout) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      topBar.setPadding(dp(12) + bars.left, dp(10) + bars.top, dp(12) + bars.right, dp(14))
      insets
    }

    setContentView(rootLayout)
  }

  private fun toolbarTextButton(label: String, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.CENTER
      minimumHeight = dp(44)
      minimumWidth = dp(44)
      setPadding(dp(10), 0, dp(10), 0)
      setOnClickListener { onClick() }
    }

  private fun toggleBars() {
    barsVisible = !barsVisible
    topBar.animate().cancel()
    if (barsVisible) {
      topBar.animate()
        .alpha(1f)
        .setDuration(160)
        .withStartAction { topBar.visibility = View.VISIBLE }
        .start()
    } else {
      topBar.animate()
        .alpha(0f)
        .setDuration(160)
        .withEndAction { topBar.visibility = View.INVISIBLE }
        .start()
    }
  }

  private fun decodeSampledBitmap(path: String, maxSide: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    val rawW = bounds.outWidth
    val rawH = bounds.outHeight
    if (rawW <= 0 || rawH <= 0) return null
    var sampleSize = 1
    while (maxOf(rawW / sampleSize, rawH / sampleSize) > maxSide) {
      sampleSize *= 2
    }
    val opts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
    return runCatching { BitmapFactory.decodeFile(path, opts) }.getOrNull()
  }

  private fun renderCurrent() {
    val item = items[currentIndex]
    counterView.text = if (items.size > 1) "${currentIndex + 1} / ${items.size}" else "图片预览"
    titleView.text = item.title
    titleView.visibility = if (item.title.isNotBlank()) View.VISIBLE else View.GONE

    val gen = ++loadGeneration
    Thread({
      val bitmap = decodeSampledBitmap(item.localPath, 2048)
      runOnUiThread {
        if (isFinishing || isDestroyed || gen != loadGeneration) {
          bitmap?.recycle()
          return@runOnUiThread
        }
        if (bitmap == null) {
          YinoNativeUi.showToast(this, "无法加载图片")
          return@runOnUiThread
        }
        val old = currentBitmap
        currentBitmap = bitmap
        imageView.setZoomBitmap(bitmap)
        if (old != null && old !== bitmap) {
          old.recycle()
        }
      }
    }, "yino-img-decode").start()
  }

  private fun saveCurrentToAlbum() {
    val item = items[currentIndex]
    Thread({
      val file = File(item.localPath)
      val bytes = runCatching { file.readBytes() }.getOrNull()
      if (bytes == null || bytes.isEmpty()) {
        YinoNativeUi.showToast(this, "读取图片失败")
        return@Thread
      }
      val ext = file.extension.lowercase()
      val mime = when (ext) {
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "gif" -> "image/gif"
        "bmp" -> "image/bmp"
        else -> "image/png"
      }
      YinoNativeUi.saveImageToAlbum(this, bytes, file.name, mime)
    }, "yino-img-save").start()
  }

  private fun shareCurrent() {
    val item = items[currentIndex]
    YinoFileOpener.shareFile(this, item.localPath, "image/*", item.title)
  }

  private fun openMoreMenu() {
    val item = items[currentIndex]
    Thread({
      val qrBitmap = decodeSampledBitmap(item.localPath, 1024)
      val qr = try {
        qrBitmap?.let { decodeQrFromBitmap(it) }
      } finally {
        qrBitmap?.recycle()
      }
      val file = File(item.localPath)
      val badge = file.extension.uppercase().ifEmpty { "图片" }
      val subtitle = if (file.length() > 0L) "$badge · ${formatFileSize(file.length())}" else badge
      val arr = JSONArray().apply {
        if (!qr.isNullOrBlank()) {
          put(
            org.json.JSONObject()
              .put("id", "qr")
              .put("label", "识别二维码")
              .put("icon", "qr"),
          )
        }
        put(
          org.json.JSONObject()
            .put("id", "open_external")
            .put("label", "其他应用")
            .put("icon", "open_external"),
        )
        put(
          org.json.JSONObject()
            .put("id", "share")
            .put("label", "分享图片")
            .put("icon", "share"),
        )
        put(
          org.json.JSONObject()
            .put("id", "save")
            .put("label", "保存相册")
            .put("icon", "download"),
        )
      }
      val spec = org.json.JSONObject()
        .put("layout", "grid")
        .put("badge", badge)
        .put("title", item.title)
        .put("subtitle", subtitle)
        .put("items", arr)
        .toString()
      when (YinoNativeSheet.showActionSheet(this, spec)) {
        "qr" -> {
          if (!qr.isNullOrBlank()) {
            if (qr.startsWith("http://") || qr.startsWith("https://")) {
              runOnUiThread { YinoFileOpener.openWebUrlCustomTab(this, qr, true) }
            } else {
              YinoNativeUi.writeClipboardText(this, qr)
              YinoNativeUi.showToast(this, "已复制二维码内容")
            }
          }
        }
        "open_external" -> runOnUiThread {
          YinoFileOpener.openFileWithDefaultView(this, item.localPath, "image/*", item.title)
        }
        "share" -> runOnUiThread { shareCurrent() }
        "save" -> saveCurrentToAlbum()
      }
    }, "yino-img-menu").start()
  }

  private fun decodeQrFromBitmap(bitmap: Bitmap): String? {
    return try {
      val width = bitmap.width
      val height = bitmap.height
      val pixels = IntArray(width * height)
      bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
      val source = RGBLuminanceSource(width, height, pixels)
      val binary = BinaryBitmap(HybridBinarizer(source))
      val hints = mapOf(
        DecodeHintType.TRY_HARDER to true,
        DecodeHintType.ALSO_INVERTED to true,
      )
      MultiFormatReader().decode(binary, hints)?.text?.trim()?.takeIf { it.isNotEmpty() }
    } catch (_: Exception) {
      null
    }
  }

  override fun onDestroy() {
    loadGeneration += 1
    if (::imageView.isInitialized) {
      imageView.setImageDrawable(null)
    }
    currentBitmap?.recycle()
    currentBitmap = null
    super.onDestroy()
  }

  private fun formatFileSize(bytes: Long): String = when {
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> String.format("%.1f KB", bytes / 1024.0)
    else -> String.format("%.1f MB", bytes / (1024.0 * 1024.0))
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}

private class ZoomableImageView(context: Context) : ImageView(context) {
  var onSingleTap: (() -> Unit)? = null
  var onSwipeNext: (() -> Unit)? = null
  var onSwipePrev: (() -> Unit)? = null
  var onPullDismiss: (() -> Unit)? = null
  var onPullProgress: ((Float) -> Unit)? = null

  private val drawMatrix = Matrix()
  private var baseScale = 1f
  private var currentScale = 1f
  private val lastTouch = PointF()
  private var pullingDown = false
  private var pullOffsetY = 0f

  private val scaleDetector = ScaleGestureDetector(
    context,
    object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        val factor = detector.scaleFactor
        val target = (currentScale * factor).coerceIn(1f, 5f)
        val actual = target / currentScale
        currentScale = target
        drawMatrix.postScale(actual, actual, detector.focusX, detector.focusY)
        clampTranslation()
        imageMatrix = drawMatrix
        return true
      }
    },
  )

  private val gestureDetector = GestureDetector(
    context,
    object : GestureDetector.SimpleOnGestureListener() {
      override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
        onSingleTap?.invoke()
        return true
      }

      override fun onDoubleTap(e: MotionEvent): Boolean {
        if (currentScale > 1.2f) {
          fitToCenter()
        } else {
          val target = 2.5f
          val actual = target / currentScale
          currentScale = target
          drawMatrix.postScale(actual, actual, e.x, e.y)
          clampTranslation()
          imageMatrix = drawMatrix
        }
        return true
      }

      override fun onFling(
        e1: MotionEvent?,
        e2: MotionEvent,
        velocityX: Float,
        velocityY: Float,
      ): Boolean {
        if (currentScale > 1.05f || e1 == null) return false
        val dx = e2.x - e1.x
        val dy = e2.y - e1.y
        if (abs(dx) > abs(dy) && abs(dx) > 100 && abs(velocityX) > 300) {
          if (dx < 0) onSwipeNext?.invoke() else onSwipePrev?.invoke()
          return true
        }
        return false
      }
    },
  )

  init {
    scaleType = ScaleType.MATRIX
  }

  fun setZoomBitmap(bitmap: Bitmap) {
    setImageBitmap(bitmap)
    post { fitToCenter() }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w > 0 && h > 0 && (w != oldw || h != oldh)) {
      post { fitToCenter() }
    }
  }

  private fun fitToCenter() {
    val d = drawable ?: return
    val vw = width.toFloat()
    val vh = height.toFloat()
    val dw = d.intrinsicWidth.toFloat().coerceAtLeast(1f)
    val dh = d.intrinsicHeight.toFloat().coerceAtLeast(1f)
    if (vw <= 0f || vh <= 0f) return
    baseScale = minOf(vw / dw, vh / dh)
    currentScale = 1f
    val tx = (vw - dw * baseScale) / 2f
    val ty = (vh - dh * baseScale) / 2f
    drawMatrix.reset()
    drawMatrix.postScale(baseScale, baseScale)
    drawMatrix.postTranslate(tx, ty)
    imageMatrix = drawMatrix
    translationY = 0f
    scaleX = 1f
    scaleY = 1f
    onPullProgress?.invoke(0f)
  }

  private fun clampTranslation() {
    val d = drawable ?: return
    val vw = width.toFloat()
    val vh = height.toFloat()
    if (vw <= 0f || vh <= 0f) return
    val values = FloatArray(9)
    drawMatrix.getValues(values)
    val contentW = d.intrinsicWidth.toFloat() * values[Matrix.MSCALE_X]
    val contentH = d.intrinsicHeight.toFloat() * values[Matrix.MSCALE_Y]
    val tx = values[Matrix.MTRANS_X]
    val ty = values[Matrix.MTRANS_Y]
    val clampedX = if (contentW <= vw) (vw - contentW) / 2f else tx.coerceIn(vw - contentW, 0f)
    val clampedY = if (contentH <= vh) (vh - contentH) / 2f else ty.coerceIn(vh - contentH, 0f)
    if (clampedX != tx || clampedY != ty) {
      drawMatrix.postTranslate(clampedX - tx, clampedY - ty)
    }
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    scaleDetector.onTouchEvent(event)
    gestureDetector.onTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        lastTouch.set(event.x, event.y)
        pullingDown = false
        pullOffsetY = 0f
      }
      MotionEvent.ACTION_MOVE -> {
        if (!scaleDetector.isInProgress && event.pointerCount == 1) {
          val dx = event.x - lastTouch.x
          val dy = event.y - lastTouch.y
          if (currentScale > 1.05f) {
            drawMatrix.postTranslate(dx, dy)
            clampTranslation()
            imageMatrix = drawMatrix
            lastTouch.set(event.x, event.y)
          } else if (dy > 0 && abs(dy) > abs(dx)) {
            pullingDown = true
            pullOffsetY += dy
            translationY = pullOffsetY
            val frac = (pullOffsetY / 420f).coerceIn(0f, 1f)
            val s = 1f - frac * 0.2f
            scaleX = s
            scaleY = s
            onPullProgress?.invoke(frac)
            lastTouch.set(event.x, event.y)
          }
        }
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        if (pullingDown) {
          if (pullOffsetY > 180f) {
            onPullDismiss?.invoke()
          } else {
            animate().translationY(0f).scaleX(1f).scaleY(1f).setDuration(180).start()
            onPullProgress?.invoke(0f)
          }
          pullingDown = false
          pullOffsetY = 0f
        }
      }
    }
    return true
  }
}
