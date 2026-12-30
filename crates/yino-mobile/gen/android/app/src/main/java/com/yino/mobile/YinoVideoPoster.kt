package com.yino.mobile

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.os.Build
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/**
 * Android 原生视频首帧封面抽取器。
 *
 * 使用系统 `MediaMetadataRetriever` 抽取缩放后的首帧 JPEG 并原子落盘，
 * 使移动端内嵌视频在未点击播放前仅渲染静态 `<img>`，避免常驻硬件解码器。
 */
object YinoVideoPoster {
  private const val TAG = "YinoVideoPoster"
  private const val JPEG_QUALITY = 82
  private const val MIN_DIM_PX = 128
  private const val MAX_DIM_PX = 1280
  private const val BLACK_LUMA_AVG_THRESHOLD = 10.0
  private const val BLACK_LUMA_MAX_THRESHOLD = 24.0
  private const val BLACK_PROBE_MIN_DURATION_MS = 800L
  private const val BLACK_PROBE_MAX_US = 1_000_000L

  /**
   * 抽取视频首帧并写入 [outputPath]。
   *
   * 成功返回 JSON 字符串 `{"durationMs":...,"width":...,"height":...}`，失败返回 `null`。
   */
  @JvmStatic
  fun extract(
    sourceUrl: String,
    localPath: String,
    outputPath: String,
    maxDimPx: Int,
  ): String? {
    val clampedMax = maxDimPx.coerceIn(MIN_DIM_PX, MAX_DIM_PX)
    val retriever = MediaMetadataRetriever()
    var frame: Bitmap? = null
    return try {
      val localFile = localPath.trim().takeIf { it.isNotEmpty() }?.let(::File)
      if (localFile != null && localFile.isFile && localFile.length() > 0L) {
        retriever.setDataSource(localFile.absolutePath)
      } else {
        val trimmedUrl = sourceUrl.trim()
        if (trimmedUrl.isEmpty()) {
          return null
        }
        // HTTP/回环 URL 必须使用 2 参重载，否则会抛 IllegalArgumentException。
        retriever.setDataSource(trimmedUrl, HashMap())
      }

      val durationMs = retriever
        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        ?.toLongOrNull()
        ?.coerceAtLeast(0L)
        ?: 0L

      frame = grabScaledFrame(
        retriever,
        0L,
        MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
        clampedMax,
      )

      if (frame != null && isNearlyBlack(frame) && durationMs >= BLACK_PROBE_MIN_DURATION_MS) {
        val probeUs = minOf(BLACK_PROBE_MAX_US, durationMs * 500L)
        val probeFrame = grabScaledFrame(
          retriever,
          probeUs,
          MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
          clampedMax,
        )
        if (probeFrame != null) {
          if (!isNearlyBlack(probeFrame)) {
            if (!frame.isRecycled) frame.recycle()
            frame = probeFrame
          } else {
            if (!probeFrame.isRecycled) probeFrame.recycle()
          }
        }
      }

      if (frame == null) {
        frame = grabScaledFrame(
          retriever,
          -1L,
          MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
          clampedMax,
        ) ?: retriever.getFrameAtTime(-1L)?.let { downscaleIfNeeded(it, clampedMax) }
      }

      val ready = frame ?: return null
      val outFile = File(outputPath)
      outFile.parentFile?.mkdirs()
      val tmpFile = File(outFile.parentFile, "${outFile.name}.tmp")
      FileOutputStream(tmpFile).use { stream ->
        val compressed = ready.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, stream)
        stream.flush()
        if (!compressed) {
          tmpFile.delete()
          return null
        }
      }
      if (!tmpFile.renameTo(outFile)) {
        tmpFile.copyTo(outFile, overwrite = true)
        tmpFile.delete()
      }
      JSONObject()
        .put("durationMs", durationMs)
        .put("width", ready.width)
        .put("height", ready.height)
        .toString()
    } catch (err: Exception) {
      Log.w(TAG, "extract poster failed", err)
      null
    } finally {
      if (frame != null && !frame.isRecycled) {
        frame.recycle()
      }
      runCatching { retriever.release() }
    }
  }

  private fun grabScaledFrame(
    retriever: MediaMetadataRetriever,
    timeUs: Long,
    option: Int,
    maxDim: Int,
  ): Bitmap? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      retriever.getScaledFrameAtTime(timeUs, option, maxDim, maxDim)
    } else {
      retriever.getFrameAtTime(timeUs, option)?.let { downscaleIfNeeded(it, maxDim) }
    }
  }

  private fun downscaleIfNeeded(src: Bitmap, maxDim: Int): Bitmap {
    val w = src.width
    val h = src.height
    if (w <= maxDim && h <= maxDim) {
      return src
    }
    val scale = maxDim.toFloat() / maxOf(w, h).toFloat()
    val targetW = maxOf(1, (w * scale).toInt())
    val targetH = maxOf(1, (h * scale).toInt())
    val scaled = Bitmap.createScaledBitmap(src, targetW, targetH, true)
    if (scaled !== src && !src.isRecycled) {
      src.recycle()
    }
    return scaled
  }

  private fun isNearlyBlack(bitmap: Bitmap): Boolean {
    val w = bitmap.width
    val h = bitmap.height
    if (w <= 0 || h <= 0) {
      return false
    }
    var sum = 0.0
    var maxLuma = 0.0
    var count = 0
    for (gy in 0 until 8) {
      val y = ((gy + 0.5) * h / 8.0).toInt().coerceIn(0, h - 1)
      for (gx in 0 until 8) {
        val x = ((gx + 0.5) * w / 8.0).toInt().coerceIn(0, w - 1)
        val px = bitmap.getPixel(x, y)
        val r = (px shr 16) and 0xFF
        val g = (px shr 8) and 0xFF
        val b = px and 0xFF
        val luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        sum += luma
        if (luma > maxLuma) {
          maxLuma = luma
        }
        count++
      }
    }
    if (count == 0) {
      return false
    }
    val avg = sum / count
    return avg < BLACK_LUMA_AVG_THRESHOLD && maxLuma < BLACK_LUMA_MAX_THRESHOLD
  }
}
