package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.ParcelFileDescriptor
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 原生 PDF 阅读器（基于 Android SDK 内置 PdfRenderer）：
 * 支持按屏宽逐页渲染、原生工具栏一键「其他应用打开 / 分享」，零第三方重依赖。
 */
class YinoPdfViewerActivity : AppCompatActivity() {
  companion object {
    private const val TAG = "YinoPdfViewer"
    private const val EXTRA_LOCAL_PATH = "local_path"
    private const val EXTRA_TITLE = "pdf_title"
    private const val PAGE_BATCH_SIZE = 8
    private const val MAX_RENDER_WIDTH_PX = 1280

    fun launch(context: Context, localPath: String, title: String): Boolean {
      return try {
        val intent = Intent(context, YinoPdfViewerActivity::class.java).apply {
          putExtra(EXTRA_LOCAL_PATH, localPath)
          putExtra(EXTRA_TITLE, title)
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

  private var pfd: ParcelFileDescriptor? = null
  private var renderer: PdfRenderer? = null
  private val renderLock = Any()
  private val destroyed = AtomicBoolean(false)
  private val loadingBatch = AtomicBoolean(false)
  private val bitmaps = mutableListOf<Bitmap>()
  private val imageViews = mutableListOf<ImageView>()
  private var renderedCount = 0
  private var totalPageCount = 0
  private var loadMoreBtn: TextView? = null
  private var pdfPath = ""
  private var pdfTitle = "PDF 文档"

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    pdfPath = intent.getStringExtra(EXTRA_LOCAL_PATH)?.trim().orEmpty()
    pdfTitle = intent.getStringExtra(EXTRA_TITLE)?.trim().orEmpty().ifEmpty { "PDF 文档" }
    val file = File(pdfPath)
    if (!file.isFile) {
      YinoNativeUi.showToast(this, "PDF 文件不存在")
      finish()
      return
    }

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(attrColor(com.google.android.material.R.attr.colorSurfaceContainerLow, Color.rgb(242, 242, 245)))
    }

    val topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setBackgroundColor(attrColor(com.google.android.material.R.attr.colorSurface, Color.WHITE))
      setPadding(dp(12), dp(8), dp(12), dp(8))
    }
    val textPrimary = attrColor(com.google.android.material.R.attr.colorOnSurface, Color.BLACK)
    topBar.addView(barBtn("返回", textPrimary) { finish() })
    topBar.addView(
      TextView(this).apply {
        text = pdfTitle
        setTextColor(textPrimary)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        maxLines = 1
        setPadding(dp(8), 0, dp(8), 0)
      },
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )
    topBar.addView(
      barBtn("其他应用", textPrimary) {
        YinoFileOpener.openFileWithDefaultView(this, pdfPath, "application/pdf", pdfTitle)
      },
    )
    topBar.addView(
      barBtn("分享", textPrimary) {
        YinoFileOpener.shareFile(this, pdfPath, "application/pdf", pdfTitle)
      },
    )
    root.addView(topBar)

    val pagesContainer = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(10), dp(10), dp(10), dp(24))
    }
    val scroll = ScrollView(this).apply {
      addView(pagesContainer)
    }
    root.addView(
      scroll,
      LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f),
    )

    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      topBar.setPadding(dp(12) + bars.left, dp(8) + bars.top, dp(12) + bars.right, dp(8))
      pagesContainer.setPadding(dp(10) + bars.left, dp(10), dp(10) + bars.right, dp(24) + bars.bottom)
      insets
    }

    setContentView(root)
    renderPages(file, pagesContainer)
  }

  private fun renderPages(file: File, container: LinearLayout) {
    val targetWidth = minOf(
      (resources.displayMetrics.widthPixels - dp(20)).coerceAtLeast(320),
      MAX_RENDER_WIDTH_PX,
    )
    Thread({
      try {
        synchronized(renderLock) {
          if (destroyed.get()) return@Thread
          val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
          pfd = descriptor
          val pdf = PdfRenderer(descriptor)
          renderer = pdf
          totalPageCount = pdf.pageCount
        }
        renderNextBatch(container, targetWidth)
      } catch (err: Exception) {
        Log.e(TAG, "renderPages failed", err)
        if (!destroyed.get()) {
          YinoNativeUi.showToast(this, "PDF 渲染失败，请点击「其他应用」打开")
        }
      }
    }, "yino-pdf-open").start()
  }

  private fun renderNextBatch(container: LinearLayout, targetWidth: Int) {
    if (!loadingBatch.compareAndSet(false, true)) return
    Thread({
      val batch = mutableListOf<Bitmap>()
      var hasMore = false
      var remaining = 0
      try {
        synchronized(renderLock) {
          val pdf = renderer ?: return@Thread
          if (destroyed.get()) return@Thread
          val end = minOf(renderedCount + PAGE_BATCH_SIZE, totalPageCount)
          for (index in renderedCount until end) {
            if (destroyed.get()) break
            val page = pdf.openPage(index)
            val ratio = page.height.toFloat() / page.width.toFloat().coerceAtLeast(1f)
            val height = (targetWidth * ratio).toInt().coerceAtLeast(1)
            val bitmap = Bitmap.createBitmap(targetWidth, height, Bitmap.Config.ARGB_8888)
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            page.close()
            batch.add(bitmap)
          }
          renderedCount = end
          hasMore = renderedCount < totalPageCount
          remaining = totalPageCount - renderedCount
        }
        val discarded = synchronized(bitmaps) {
          if (destroyed.get()) {
            true
          } else {
            bitmaps.addAll(batch)
            false
          }
        }
        if (discarded) {
          batch.forEach { it.recycle() }
          return@Thread
        }
        runOnUiThread {
          if (destroyed.get() || isFinishing || isDestroyed) return@runOnUiThread
          loadMoreBtn?.let { container.removeView(it) }
          loadMoreBtn = null
          for (bitmap in batch) {
            val iv = ImageView(this).apply {
              setImageBitmap(bitmap)
              adjustViewBounds = true
              setBackgroundColor(Color.WHITE)
            }
            imageViews.add(iv)
            container.addView(
              iv,
              LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
              ).apply { bottomMargin = dp(12) },
            )
          }
          if (hasMore) {
            val nextCount = minOf(remaining, PAGE_BATCH_SIZE)
            val btn = TextView(this).apply {
              text = "继续加载下 $nextCount 页（剩余 $remaining 页）"
              setTextColor(attrColor(com.google.android.material.R.attr.colorOnSurface, Color.BLACK))
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
              gravity = Gravity.CENTER
              minimumHeight = dp(48)
              setPadding(dp(12), dp(12), dp(12), dp(12))
              setOnClickListener { renderNextBatch(container, targetWidth) }
            }
            loadMoreBtn = btn
            container.addView(btn)
          }
        }
      } finally {
        loadingBatch.set(false)
      }
    }, "yino-pdf-batch").start()
  }

  private fun barBtn(label: String, color: Int, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      setTextColor(color)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.CENTER
      minimumHeight = dp(44)
      setPadding(dp(10), 0, dp(10), 0)
      setOnClickListener { onClick() }
    }

  private fun attrColor(attr: Int, fallback: Int): Int {
    val out = TypedValue()
    return if (theme.resolveAttribute(attr, out, true)) out.data else fallback
  }

  override fun onDestroy() {
    destroyed.set(true)
    imageViews.forEach { it.setImageDrawable(null) }
    imageViews.clear()
    synchronized(renderLock) {
      runCatching { renderer?.close() }
      runCatching { pfd?.close() }
      renderer = null
      pfd = null
    }
    synchronized(bitmaps) {
      bitmaps.forEach { it.recycle() }
      bitmaps.clear()
    }
    super.onDestroy()
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
