package com.axon.mobile

import android.Manifest
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileInputStream

/** 把 Rust 分块拉取到应用缓存的附件流式写入系统下载目录（Download/Axon）。 */
internal object AxonFileSaver {
  private const val TAG = "AxonFileSaver"
  private const val COPY_BUFFER_BYTES = 64 * 1024
  private const val SUBDIR = "Axon"

  fun saveFileToDownloads(
    context: Context?,
    sourcePath: String,
    name: String,
    mime: String,
  ): Boolean {
    val app = context ?: return false
    val sourceFile = File(sourcePath)
    if (!sourceFile.isFile || sourceFile.length() <= 0L) {
      AxonNativeUi.showToast(app, "保存附件失败：临时文件不存在或为空")
      return false
    }
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        saveViaMediaStore(app, sourceFile, name, mime)
      } else {
        saveViaLegacyDownloads(app, sourceFile, name, mime)
      }
    } catch (error: Exception) {
      Log.e(TAG, "saveFileToDownloads failed", error)
      val reason = error.message ?: "未知错误"
      AxonNativeUi.showToast(app, "保存附件失败：$reason")
      false
    }
  }

  private fun saveViaMediaStore(
    app: Context,
    sourceFile: File,
    name: String,
    mime: String,
  ): Boolean {
    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, name)
      put(MediaStore.Downloads.MIME_TYPE, mime)
      put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$SUBDIR")
      put(MediaStore.Downloads.IS_PENDING, 1)
    }
    val uri = app.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
      ?: run {
        AxonNativeUi.showToast(app, "保存附件失败：无法创建下载条目")
        return false
      }
    try {
      val output = app.contentResolver.openOutputStream(uri)
        ?: throw IllegalStateException("无法打开下载输出流")
      FileInputStream(sourceFile).use { input ->
        output.use { out ->
          input.copyTo(out, COPY_BUFFER_BYTES)
          out.flush()
        }
      }
    } catch (error: Exception) {
      app.contentResolver.delete(uri, null, null)
      val reason = error.message ?: "未知错误"
      AxonNativeUi.showToast(app, "保存附件失败：$reason")
      return false
    }
    values.clear()
    values.put(MediaStore.Downloads.IS_PENDING, 0)
    app.contentResolver.update(uri, values, null, null)
    AxonNativeUi.showToast(app, "已保存到下载/$SUBDIR：$name")
    return true
  }

  private fun saveViaLegacyDownloads(
    app: Context,
    sourceFile: File,
    name: String,
    mime: String,
  ): Boolean {
    if (ContextCompat.checkSelfPermission(app, Manifest.permission.WRITE_EXTERNAL_STORAGE)
      != PackageManager.PERMISSION_GRANTED
    ) {
      AxonNativeUi.showToast(app, "请先授予存储权限后再保存附件")
      return false
    }
    val dir = File(
      Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
      SUBDIR,
    )
    if (!dir.exists() && !dir.mkdirs()) {
      AxonNativeUi.showToast(app, "保存附件失败：无法创建下载目录")
      return false
    }
    val target = uniqueTarget(dir, name)
    FileInputStream(sourceFile).use { input ->
      target.outputStream().use { out ->
        input.copyTo(out, COPY_BUFFER_BYTES)
        out.flush()
      }
    }
    MediaScannerConnection.scanFile(app, arrayOf(target.absolutePath), arrayOf(mime), null)
    AxonNativeUi.showToast(app, "已保存到下载/$SUBDIR：${target.name}")
    return true
  }

  private fun uniqueTarget(dir: File, name: String): File {
    val initial = File(dir, name)
    if (!initial.exists()) return initial
    val dot = name.lastIndexOf('.')
    val stem = if (dot > 0) name.substring(0, dot) else name
    val ext = if (dot > 0) name.substring(dot) else ""
    for (index in 1..99) {
      val candidate = File(dir, "$stem ($index)$ext")
      if (!candidate.exists()) return candidate
    }
    return File(dir, "${System.currentTimeMillis()}-$name")
  }
}
