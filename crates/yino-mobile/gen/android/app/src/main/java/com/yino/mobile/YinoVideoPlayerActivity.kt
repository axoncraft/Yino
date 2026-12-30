package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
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
class YinoVideoPlayerActivity : AppCompatActivity() {
  companion object {
    private const val TAG = "YinoVideoPlayer"
    private const val EXTRA_URL = "video_url"
    private const val EXTRA_TITLE = "video_title"
    private const val EXTRA_LOCAL_PATH = "local_path"
    private const val EXTRA_START_MS = "start_ms"

    fun launch(
      context: Context,
      url: String,
      title: String,
      localPath: String?,
      startMs: Int = 0,
    ): Boolean {
      return try {
        val intent = Intent(context, YinoVideoPlayerActivity::class.java).apply {
          putExtra(EXTRA_URL, url)
          putExtra(EXTRA_TITLE, title)
          putExtra(EXTRA_START_MS, startMs.coerceAtLeast(0))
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

  private var videoView: VideoView? = null
  private var topBar: LinearLayout? = null
  private var spinner: ProgressBar? = null
  private var localPath: String? = null
  private var videoTitle = "视频播放"
  private var barsVisible = true
  private var appliedInitialSeek = false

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
    val startMs = intent.getIntExtra(EXTRA_START_MS, 0).coerceAtLeast(0)

    val uri = when {
      localPath != null -> YinoFileOpener.buildFileUri(this, File(localPath!!))
      rawUrl.isNotEmpty() -> runCatching { Uri.parse(rawUrl) }.getOrNull()
      else -> null
    }
    if (uri == null) {
      YinoNativeUi.showToast(this, "视频地址无效")
      finish()
      return
    }

    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }

    val vv = VideoView(this)
    videoView = vv
    val controller = MediaController(this)
    controller.setAnchorView(vv)
    vv.setMediaController(controller)
    root.addView(
      vv,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
        Gravity.CENTER,
      ),
    )

    val sp = ProgressBar(this)
    spinner = sp
    root.addView(
      sp,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.CENTER,
      ),
    )

    val tb = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(12), dp(10), dp(12), dp(14))
      background = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.argb(185, 0, 0, 0), Color.TRANSPARENT),
      )
    }
    topBar = tb
    tb.addView(toolbarButton("关闭") { finish() })
    tb.addView(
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
      tb.addView(
        toolbarButton("其他应用") {
          YinoFileOpener.openFileWithDefaultView(this, localPath!!, "video/*", videoTitle)
        },
      )
      tb.addView(
        toolbarButton("分享") {
          YinoFileOpener.shareFile(this, localPath!!, "video/*", videoTitle)
        },
      )
    }
    root.addView(
      tb,
      FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
        Gravity.TOP,
      ),
    )

    ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      tb.setPadding(dp(12) + bars.left, dp(10) + bars.top, dp(12) + bars.right, dp(14))
      insets
    }

    vv.setOnPreparedListener { mp ->
      sp.visibility = View.GONE
      mp.setOnInfoListener { _, what, _ ->
        when (what) {
          MediaPlayer.MEDIA_INFO_BUFFERING_START -> {
            sp.visibility = View.VISIBLE
            true
          }
          MediaPlayer.MEDIA_INFO_BUFFERING_END,
          MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START -> {
            sp.visibility = View.GONE
            true
          }
          else -> false
        }
      }
      if (!appliedInitialSeek && startMs > 0) {
        appliedInitialSeek = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          mp.seekTo(startMs.toLong(), MediaPlayer.SEEK_CLOSEST_SYNC)
        } else {
          mp.seekTo(startMs)
        }
      }
      mp.start()
    }
    vv.setOnErrorListener { _, what, extra ->
      Log.e(TAG, "video playback error what=$what extra=$extra uri=$uri")
      sp.visibility = View.GONE
      YinoNativeUi.showToast(this, "无法播放此视频，可尝试用其他应用打开")
      true
    }
    val tapDetector = GestureDetector(
      this,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
          barsVisible = !barsVisible
          tb.visibility = if (barsVisible) View.VISIBLE else View.INVISIBLE
          return true
        }
      },
    )
    vv.setOnTouchListener { _, event ->
      tapDetector.onTouchEvent(event)
      false
    }
    vv.setVideoURI(uri)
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
    val vv = videoView
    if (vv != null && vv.isPlaying) {
      vv.pause()
    }
  }

  override fun onDestroy() {
    videoView?.setMediaController(null)
    videoView?.stopPlayback()
    videoView = null
    topBar = null
    spinner = null
    super.onDestroy()
  }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
