package com.axon.mobile

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicReference

/**
 * 原生媒体选择与扫码启动器（TakePicture / 系统 Photo Picker / SAF OpenMultipleDocuments / 原生扫码）。
 */
internal object AxonMediaPicker {
  private const val TAG = "AxonMediaPicker"
  private const val MAX_PICKED_BYTES = 10L * 1024L * 1024L
  private const val COPY_BUF = 64 * 1024
  private val mainHandler = Handler(Looper.getMainLooper())

  @Volatile
  private var activityRef: WeakReference<Activity>? = null
  private var takePictureLauncher: ActivityResultLauncher<Uri>? = null
  private var pickMediaLauncher: ActivityResultLauncher<PickVisualMediaRequest>? = null
  private var openDocsLauncher: ActivityResultLauncher<Array<String>>? = null
  private var qrLauncher: ActivityResultLauncher<Intent>? = null
  private var cameraPermissionLauncher: ActivityResultLauncher<String>? = null

  private val pendingLock = Any()
  private var pendingCameraFile: File? = null
  private var pendingMediaLatch: CountDownLatch? = null
  private var pendingMediaResult: AtomicReference<String>? = null
  private var pendingQrLatch: CountDownLatch? = null
  private var pendingQrResult: AtomicReference<String?>? = null

  fun attachActivity(
    activity: Activity,
    camera: ActivityResultLauncher<Uri>,
    album: ActivityResultLauncher<PickVisualMediaRequest>,
    docs: ActivityResultLauncher<Array<String>>,
    qr: ActivityResultLauncher<Intent>,
    cameraPermission: ActivityResultLauncher<String>,
  ) {
    activityRef = WeakReference(activity)
    takePictureLauncher = camera
    pickMediaLauncher = album
    openDocsLauncher = docs
    qrLauncher = qr
    cameraPermissionLauncher = cameraPermission
  }

  fun detachActivity(activity: Activity) {
    if (activityRef?.get() === activity) {
      activityRef = null
      takePictureLauncher = null
      pickMediaLauncher = null
      openDocsLauncher = null
      qrLauncher = null
      cameraPermissionLauncher = null
      cancelAllPending()
    }
  }

  fun onCameraPermissionResult(granted: Boolean) {
    val activity = activityRef?.get() ?: run {
      completeMedia(emptyResultJson())
      return
    }
    if (!granted) {
      AxonNativeUi.showToast(activity, "请先授予相机权限后再拍照")
      completeMedia(emptyResultJson())
      return
    }
    launchCameraCapture(activity)
  }

  private fun launchCameraCapture(activity: Activity) {
    val launcher = takePictureLauncher ?: run {
      completeMedia(emptyResultJson())
      return
    }
    val dir = File(activity.cacheDir, "camera-captures").apply { mkdirs() }
    val photo = File(dir, "photo-${System.currentTimeMillis()}.jpg")
    synchronized(pendingLock) { pendingCameraFile = photo }
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", photo)
    launcher.launch(uri)
  }

  private fun cleanupExpiredFiles(dir: File, maxAgeMs: Long = 3_600_000L) {
    if (!dir.isDirectory) return
    val cutoff = System.currentTimeMillis() - maxAgeMs
    dir.listFiles()?.forEach { file ->
      if (file.isFile && file.lastModified() < cutoff) {
        runCatching { file.delete() }
      }
    }
  }

  fun onCameraResult(ok: Boolean) {
    val activity = activityRef?.get()
    val file = synchronized(pendingLock) {
      val current = pendingCameraFile
      pendingCameraFile = null
      current
    }
    if (!ok || activity == null || file == null || !file.isFile || file.length() <= 0L) {
      file?.delete()
      completeMedia(emptyResultJson())
      return
    }
    if (file.length() > MAX_PICKED_BYTES) {
      file.delete()
      AxonNativeUi.showToast(activity, "拍摄图片超过 10 MB 上限")
      completeMedia(emptyResultJson(skippedTooLarge = 1))
      return
    }
    val arr = JSONArray().put(
      JSONObject().apply {
        put("path", file.absolutePath)
        put("name", file.name)
        put("mime", "image/jpeg")
        put("sizeBytes", file.length())
      },
    )
    completeMedia(JSONObject().put("files", arr).put("skippedTooLarge", 0).toString())
  }

  fun onUrisSelected(uris: List<Uri>) {
    val activity = activityRef?.get()
    if (activity == null || uris.isEmpty()) {
      completeMedia(emptyResultJson())
      return
    }
    Thread({
      val files = JSONArray()
      var skippedTooLarge = 0
      val dir = File(activity.cacheDir, "picked-uploads").apply { mkdirs() }
      for ((index, uri) in uris.withIndex()) {
        val copied = copyUriBounded(activity, uri, dir, index)
        if (copied == null) {
          continue
        }
        if (copied.tooLarge) {
          skippedTooLarge += 1
          continue
        }
        val file = copied.file ?: continue
        files.put(
          JSONObject().apply {
            put("path", file.absolutePath)
            put("name", copied.name)
            put("mime", copied.mime)
            put("sizeBytes", file.length())
          },
        )
      }
      if (skippedTooLarge > 0) {
        AxonNativeUi.showToast(activity, "已跳过 $skippedTooLarge 个超过 10 MB 的文件")
      }
      completeMedia(
        JSONObject()
          .put("files", files)
          .put("skippedTooLarge", skippedTooLarge)
          .toString(),
      )
    }, "axon-media-copy").start()
  }

  fun onQrResult(rawValue: String?) {
    val latch: CountDownLatch?
    val ref: AtomicReference<String?>?
    synchronized(pendingLock) {
      latch = pendingQrLatch
      ref = pendingQrResult
      pendingQrLatch = null
      pendingQrResult = null
    }
    ref?.set(rawValue?.trim()?.takeIf { it.isNotEmpty() })
    latch?.countDown()
  }

  fun pickMediaBlocking(mode: String): String {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      return emptyResultJson()
    }
    val activity = activityRef?.get() ?: return emptyResultJson()
    if (activity.isFinishing || activity.isDestroyed) return emptyResultJson()

    val latch = CountDownLatch(1)
    val ref = AtomicReference(emptyResultJson())
    synchronized(pendingLock) {
      pendingMediaLatch?.countDown()
      pendingMediaLatch = latch
      pendingMediaResult = ref
    }

    mainHandler.post {
      try {
        cleanupExpiredFiles(File(activity.cacheDir, "camera-captures"))
        cleanupExpiredFiles(File(activity.cacheDir, "picked-uploads"))
        when (mode) {
          "camera" -> {
            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA)
              != PackageManager.PERMISSION_GRANTED
            ) {
              val permLauncher = cameraPermissionLauncher ?: run {
                AxonNativeUi.showToast(activity, "请先授予相机权限后再拍照")
                completeMedia(emptyResultJson())
                return@post
              }
              permLauncher.launch(Manifest.permission.CAMERA)
              return@post
            }
            launchCameraCapture(activity)
          }
          "album" -> {
            val launcher = pickMediaLauncher ?: run {
              completeMedia(emptyResultJson())
              return@post
            }
            launcher.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
          }
          "file" -> {
            val launcher = openDocsLauncher ?: run {
              completeMedia(emptyResultJson())
              return@post
            }
            launcher.launch(arrayOf("*/*"))
          }
          else -> completeMedia(emptyResultJson())
        }
      } catch (err: Exception) {
        Log.e(TAG, "pickMedia launch failed for mode=$mode", err)
        completeMedia(emptyResultJson())
      }
    }

    return try {
      latch.await()
      ref.get()
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      emptyResultJson()
    }
  }

  fun launchQrScannerBlocking(): String? {
    if (Looper.myLooper() == Looper.getMainLooper()) return null
    val activity = activityRef?.get() ?: return null
    if (activity.isFinishing || activity.isDestroyed) return null
    val launcher = qrLauncher ?: return null

    val latch = CountDownLatch(1)
    val ref = AtomicReference<String?>(null)
    synchronized(pendingLock) {
      pendingQrLatch?.countDown()
      pendingQrLatch = latch
      pendingQrResult = ref
    }

    mainHandler.post {
      try {
        val intent = Intent(activity, AxonQrScannerActivity::class.java)
        launcher.launch(intent)
      } catch (err: Exception) {
        Log.e(TAG, "launchQrScanner failed", err)
        onQrResult(null)
      }
    }

    return try {
      latch.await()
      ref.get()
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      null
    }
  }

  private fun completeMedia(payload: String) {
    val latch: CountDownLatch?
    val ref: AtomicReference<String>?
    synchronized(pendingLock) {
      latch = pendingMediaLatch
      ref = pendingMediaResult
      pendingMediaLatch = null
      pendingMediaResult = null
    }
    ref?.set(payload)
    latch?.countDown()
  }

  private fun cancelAllPending() {
    completeMedia(emptyResultJson())
    onQrResult(null)
  }

  private fun emptyResultJson(skippedTooLarge: Int = 0): String =
    JSONObject()
      .put("files", JSONArray())
      .put("skippedTooLarge", skippedTooLarge)
      .toString()

  private data class CopyOutcome(
    val file: File? = null,
    val name: String = "",
    val mime: String = "",
    val tooLarge: Boolean = false,
  )

  private fun copyUriBounded(context: Context, uri: Uri, dir: File, index: Int): CopyOutcome? {
    val resolver = context.contentResolver
    val mime = resolver.getType(uri)?.substringBefore(';')?.trim()?.lowercase()
      ?: "application/octet-stream"
    val rawName = resolveDisplayName(context, uri)
      ?: run {
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
        "upload-${System.currentTimeMillis()}-$index.$ext"
      }
    val safeName = rawName.replace(Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fff ]"), "_").take(100)
      .ifBlank { "upload-$index.bin" }
    val target = File(dir, "${System.currentTimeMillis()}-$index-$safeName")
    return try {
      var total = 0L
      val input = resolver.openInputStream(uri) ?: return null
      input.use { stream ->
        FileOutputStream(target).use { out ->
          val buf = ByteArray(COPY_BUF)
          while (true) {
            val read = stream.read(buf)
            if (read <= 0) break
            total += read
            if (total > MAX_PICKED_BYTES) {
              target.delete()
              return CopyOutcome(tooLarge = true)
            }
            out.write(buf, 0, read)
          }
          out.flush()
        }
      }
      if (total <= 0L) {
        target.delete()
        return null
      }
      CopyOutcome(file = target, name = safeName, mime = mime)
    } catch (err: Exception) {
      Log.w(TAG, "copyUriBounded failed", err)
      target.delete()
      null
    }
  }

  private fun resolveDisplayName(context: Context, uri: Uri): String? {
    return try {
      context.contentResolver.query(
        uri,
        arrayOf(OpenableColumns.DISPLAY_NAME),
        null,
        null,
        null,
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          val col = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (col >= 0) cursor.getString(col)?.trim()?.takeIf { it.isNotEmpty() } else null
        } else {
          null
        }
      }
    } catch (_: Exception) {
      null
    }
  }
}
