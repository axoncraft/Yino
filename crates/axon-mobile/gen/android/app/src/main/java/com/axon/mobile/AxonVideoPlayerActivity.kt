package com.axon.mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.MediaController
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.VideoView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File

/** 原生全屏视频播放器：支持本地文件与网关/回环代理 URL，自动横竖屏与常亮。 */
class AxonVideoPlayerActivity : AppCompatActivity() {
  companion object {
    private const val TAG = "AxonVideoPlayer"
    private const val EXTRA_URL = "video_url"
    private const val EXTRA_TITLE = "video_title"
    private const val EXTRA_LOCAL_PATH = "local_path"

    fun launch(context: Context, url: String, title: String, localPath: String?): Boolean {
      return try {
        val intent = Intent(context, AxonVideoPlayerActivity::class.java).apply {
          putExtra(EXTRA_URL, url)
          putExtra(EXTRA_TITLE, title)
          if (!localPath.isNullOrBlank()) putExtra(EXTRA_LOCAL_PATH, localPath)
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

  private lateinit var videoView: VideoView
  private lateinit var topBar: LinearLayout
  private lateinit var spinner: ProgressBar
  private var localPath: String? = null
  private var videoTitle = "视频播放"
  private var barsVisible = true

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT

    val rawUrl = intent.getStringExtra(EXTRA_URL)?.trim().orEmpty()
    videoTitle = intent.getStringExtra(EXTRA_TITLE)?.trim().orEmpty().ifEmpty { "视频播放" }
    localPath = intent.getStringExtra(EXTRA_LOCAL_PATH)?.trim()?.takeIf { File(it).isFile }

    val uri = when {
      localPath != null -> AxonFileOpener.buildFileUri(this, File(localPath!!))
      rawUrl.isNotEmpty() -> runCatching { Uri.parse(rawUrl) }.getOrNull()
      else -> null
    }
    if (uri == null) {
      AxonNativeUi.showToast(this, "视频地址无效")
      finish()
      return
    }

    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }

    videoView = VideoView(this)
    val controller = MediaController(this)
    controller.setAnchorView(videoView)
    videoView.setMediaController(controller)
    root.addView(
      videoView,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
        Gravity.CENTER,
      ),
    )

    spinner = ProgressBar(this)
    root.addView(
      spinner,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      ),
    )

    topBar = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(12), dp(10), dp(12), dp(14))
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.argb(185, 0, 0, 0), Color.TRANSPARENT),
      )
    }
    topBar.addView(toolbarButton("关闭") { finish() })
    topBar.addView(
      TextView(this).apply {
        text = videoTitle
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        maxLines = 1
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(8), 0, dp(8), 0)
      },
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )
    if (localPath != null) {
      topBar.addView(
        toolbarButton("其他应用") {
          AxonFileOpener.openFileWithDefaultView(this, localPath!!, "video/*", videoTitle)
        },
      )
      topBar.addView(
        toolbarButton("分享") {
          AxonFileOpener.shareFile(this, localPath!!, "video/*", videoTitle)
        },
      )
    }
    root.addView(
      topBar,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.TOP,
      ),
    )

    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      topBar.setPadding(dp(12) + bars.left, dp(10) + bars.top, dp(12) + bars.right, dp(14))
      insets
    }

    videoView.setOnPreparedListener { mp ->
      spinner.visibility = View.GONE
      mp.start()
    }
    videoView.setOnErrorListener { _, _, _ ->
      spinner.visibility = View.GONE
      AxonNativeUi.showToast(this, "无法播放此视频，可尝试用其他应用打开")
      true
    }
    val tapDetector = GestureDetector(
      this,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
          barsVisible = !barsVisible
          topBar.visibility = if (barsVisible) View.VISIBLE else View.INVISIBLE
          return true
        }
      },
    )
    videoView.setOnTouchListener { _, event ->
      tapDetector.onTouchEvent(event)
      false
    }
    videoView.setVideoURI(uri)
    setContentView(root)
  }

  private fun toolbarButton(label: String, onClick: () -> Unit): TextView =
    TextView(this).apply {
      text = label
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
      gravity = Gravity.CENTER
      minimumHeight = dp(44)
      setPadding(dp(10), 0, dp(10), 0)
      setOnClickListener { onClick() }
    }

  override fun onPause() {
    super.onPause()
    if (videoView.isPlaying) {
      videoView.pause()
    }
  }

  override fun onDestroy() {
    videoView.stopPlayback()
    super.onDestroy()
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
