package com.yino.mobile

import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONObject

/**
 * Android 原生剪贴板摘要感知与图片暂存桥接。
 *
 * 按 primaryClipDescription.timestamp 缓存最近一次摘要，避免重复聚焦时反复读取
 * primaryClip 触发 Android 12+ 的系统粘贴提示条。
 */
object YinoClipboard {
  private const val MAX_IMAGE_BYTES = 10L * 1024L * 1024L
  private const val THUMB_MAX_SIDE = 80
  private const val TAG = "YinoClipboard"

  @Volatile
  private var cachedTimestamp: Long = -1L

  @Volatile
  private var cachedSummaryJson: String? = null

  private fun emptySummaryJson(): String {
    return JSONObject().apply {
      put("kind", "empty")
      put("fingerprint", "")
      put("preview", "")
      put("sample", "")
      put("lineCount", 0)
      put("charCount", 0)
    }.toString()
  }

  private fun <T> runOnMainThread(defaultValue: T, block: () -> T): T {
    val mainLooper = Looper.getMainLooper()
    if (Looper.myLooper() == mainLooper) {
      return try {
        block()
      } catch (err: Throwable) {
        Log.w(TAG, "clipboard main-thread operation failed", err)
        defaultValue
      }
    }
    val latch = CountDownLatch(1)
    val resultRef = AtomicReference(defaultValue)
    val posted = Handler(mainLooper).post {
      try {
        resultRef.set(block())
      } catch (err: Throwable) {
        Log.w(TAG, "clipboard posted operation failed", err)
      } finally {
        latch.countDown()
      }
    }
    if (!posted) return defaultValue
    return try {
      if (latch.await(2, TimeUnit.SECONDS)) resultRef.get() else defaultValue
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      defaultValue
    }
  }

  private fun sha256Hex16(vararg parts: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256")
    for (part in parts) {
      digest.update(part)
    }
    val bytes = digest.digest()
    val out = StringBuilder(16)
    for (i in 0 until 8) {
      val b = bytes[i].toInt() and 0xff
      out.append(Character.forDigit(b ushr 4, 16))
      out.append(Character.forDigit(b and 0x0f, 16))
    }
    return out.toString()
  }

  private fun buildImageSummary(context: Context, uri: Uri): String? {
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }
    val origW = bounds.outWidth
    val origH = bounds.outHeight
    if (origW <= 0 || origH <= 0) return null

    var sampleSize = 1
    while ((origW / sampleSize) > THUMB_MAX_SIDE * 2 || (origH / sampleSize) > THUMB_MAX_SIDE * 2) {
      sampleSize *= 2
    }
    val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
    val decoded = resolver.openInputStream(uri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: return null

    val maxDim = maxOf(decoded.width, decoded.height).coerceAtLeast(1)
    val scaled = if (maxDim > THUMB_MAX_SIDE) {
      val tw = (decoded.width * THUMB_MAX_SIDE / maxDim).coerceAtLeast(1)
      val th = (decoded.height * THUMB_MAX_SIDE / maxDim).coerceAtLeast(1)
      Bitmap.createScaledBitmap(decoded, tw, th, true)
    } else {
      decoded
    }

    val thumbOut = ByteArrayOutputStream()
    scaled.compress(Bitmap.CompressFormat.JPEG, 78, thumbOut)
    val thumbBytes = thumbOut.toByteArray()
    if (scaled !== decoded) scaled.recycle()
    decoded.recycle()

    val fp = sha256Hex16(
      uri.toString().toByteArray(Charsets.UTF_8),
      "${origW}x${origH}".toByteArray(Charsets.UTF_8),
      thumbBytes,
    )
    val dataUrl = "data:image/jpeg;base64," + Base64.encodeToString(thumbBytes, Base64.NO_WRAP)

    return JSONObject().apply {
      put("kind", "image")
      put("fingerprint", fp)
      put("preview", "图片 ${origW}×${origH}")
      put("sample", "")
      put("lineCount", 0)
      put("charCount", 0)
      put("width", origW)
      put("height", origH)
      put("thumbnailDataUrl", dataUrl)
    }.toString()
  }

  private fun mimeExtension(mime: String?): String {
    return when (mime?.lowercase()) {
      "image/png" -> "png"
      "image/webp" -> "webp"
      "image/gif" -> "gif"
      else -> "jpg"
    }
  }

  @JvmStatic
  fun inspectClipboardSummaryJson(context: Context): String {
    val empty = emptySummaryJson()
    return runOnMainThread(empty) {
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return@runOnMainThread empty
      if (!clipboard.hasPrimaryClip()) {
        cachedTimestamp = -1L
        cachedSummaryJson = null
        return@runOnMainThread empty
      }
      val desc: ClipDescription = clipboard.primaryClipDescription ?: return@runOnMainThread empty
      val hasImageMime = desc.hasMimeType("image/*")
      val hasTextMime = desc.hasMimeType("text/*") || desc.hasMimeType(ClipDescription.MIMETYPE_TEXT_PLAIN)
      val hasUriMime = desc.hasMimeType(ClipDescription.MIMETYPE_TEXT_URILIST)
      if (!hasImageMime && !hasTextMime && !hasUriMime) {
        return@runOnMainThread empty
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val ts = desc.timestamp
        if (ts > 0L && ts == cachedTimestamp && cachedSummaryJson != null) {
          return@runOnMainThread cachedSummaryJson!!
        }
      }

      val clip = clipboard.primaryClip ?: return@runOnMainThread empty
      if (clip.itemCount <= 0) return@runOnMainThread empty
      val item = clip.getItemAt(0)
      val uri = item.uri

      val result = if (uri != null) {
        val resolvedMime = try {
          context.contentResolver.getType(uri)
        } catch (_: Exception) {
          null
        }
        if (resolvedMime?.startsWith("image/") == true || hasImageMime) {
          try {
            buildImageSummary(context, uri)
          } catch (err: Exception) {
            Log.w(TAG, "inspect clipboard image failed", err)
            null
          }
        } else {
          null
        }
      } else {
        null
      }

      val finalJson = if (result != null) {
        result
      } else {
        val rawText = item.text?.toString() ?: if (uri == null) item.coerceToText(context)?.toString() else null
        val trimmed = rawText?.trim() ?: ""
        if (trimmed.isEmpty()) {
          empty
        } else {
          val preview = trimmed.take(160).replace('\r', ' ').replace('\n', ' ')
          val sample = trimmed.take(2048)
          val lineCount = trimmed.count { it == '\n' } + 1
          val fp = sha256Hex16(
            trimmed.length.toString().toByteArray(Charsets.UTF_8),
            trimmed.take(2048).toByteArray(Charsets.UTF_8),
          )
          JSONObject().apply {
            put("kind", "text")
            put("fingerprint", fp)
            put("preview", preview)
            put("sample", sample)
            put("lineCount", lineCount)
            put("charCount", trimmed.length)
          }.toString()
        }
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && desc.timestamp > 0L) {
        cachedTimestamp = desc.timestamp
        cachedSummaryJson = finalJson
      }
      finalJson
    }
  }

  @JvmStatic
  fun stageClipboardImageJson(context: Context): String {
    val uri = runOnMainThread<Uri?>(null) {
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return@runOnMainThread null
      val clip = clipboard.primaryClip ?: return@runOnMainThread null
      if (clip.itemCount <= 0) return@runOnMainThread null
      clip.getItemAt(0).uri
    } ?: return JSONObject().put("error", "剪贴板中没有可用图片").toString()

    return try {
      val resolver = context.contentResolver
      val mime = resolver.getType(uri)
      val ext = mimeExtension(mime)
      val dir = File(context.cacheDir, "clipboard-stage").apply { mkdirs() }
      val target = File(dir, "clipboard-${System.currentTimeMillis()}.$ext")
      var total = 0L
      val input = resolver.openInputStream(uri)
        ?: return JSONObject().put("error", "无法读取剪贴板图片").toString()
      input.use { src ->
        FileOutputStream(target).use { dst ->
          val buffer = ByteArray(16 * 1024)
          while (true) {
            val read = src.read(buffer)
            if (read <= 0) break
            total += read
            if (total > MAX_IMAGE_BYTES) {
              target.delete()
              return JSONObject().put("error", "剪贴板图片超过 10 MB 上限").toString()
            }
            dst.write(buffer, 0, read)
          }
        }
      }
      JSONObject().apply {
        put("path", target.absolutePath)
        put("name", "clipboard.$ext")
      }.toString()
    } catch (err: Exception) {
      Log.w(TAG, "stageClipboardImageJson failed", err)
      JSONObject().put("error", "读取剪贴板图片失败：${err.message ?: "未知错误"}").toString()
    }
  }
}
