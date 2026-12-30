package com.yino.mobile

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.WindowManager
import android.webkit.MimeTypeMap
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.FileProvider
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * 原生文件打开（标准 ACTION_VIEW 支持「设为默认 / 仅一次」）、APK 安装、系统分享、
 * Chrome Custom Tabs 网页浏览与屏幕常亮桥接。
 */
internal object YinoFileOpener {
  private const val TAG = "YinoFileOpener"
  private const val APK_MIME = "application/vnd.android.package-archive"
  private val mainHandler = Handler(Looper.getMainLooper())

  private fun <T> runOnMainThreadResult(defaultValue: T, block: () -> T): T {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      return try {
        block()
      } catch (err: Exception) {
        Log.w(TAG, "main-thread action failed", err)
        defaultValue
      }
    }
    val latch = CountDownLatch(1)
    val ref = AtomicReference(defaultValue)
    val posted = mainHandler.post {
      try {
        ref.set(block())
      } catch (err: Exception) {
        Log.w(TAG, "posted main-thread action failed", err)
      } finally {
        latch.countDown()
      }
    }
    if (!posted) return defaultValue
    return try {
      if (latch.await(3, TimeUnit.SECONDS)) ref.get() else defaultValue
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      defaultValue
    }
  }

  fun resolveManagedFile(context: Context, rawPath: String): File? {
    val trimmed = rawPath.trim()
    if (trimmed.isEmpty()) {
      Log.w(TAG, "resolveManagedFile rejected empty path")
      return null
    }
    return try {
      val file = File(trimmed).canonicalFile
      val filesRoot = File(context.filesDir, "attachments").canonicalFile
      val cacheRoot = context.cacheDir.canonicalFile
      val inAttachments = file.path.startsWith(filesRoot.path + File.separator)
      val inCache = file.path.startsWith(cacheRoot.path + File.separator)
      if ((inAttachments || inCache) && file.isFile && file.length() > 0L) {
        file
      } else {
        Log.w(
          TAG,
          "resolveManagedFile rejected path=$trimmed inAttachments=$inAttachments inCache=$inCache exists=${file.isFile} len=${file.length()}",
        )
        null
      }
    } catch (err: Exception) {
      Log.w(TAG, "resolveManagedFile rejected path=$rawPath", err)
      null
    }
  }

  fun buildFileUri(context: Context, file: File): Uri =
    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)

  private fun mimeFromExtension(fileName: String): String {
    val ext = fileName.substringAfterLast('.', "").lowercase()
    return when (ext) {
      "apk" -> APK_MIME
      "pdf" -> "application/pdf"
      "md", "markdown" -> "text/markdown"
      "txt", "log" -> "text/plain"
      "json" -> "application/json"
      "csv" -> "text/csv"
      "zip" -> "application/zip"
      "7z" -> "application/x-7z-compressed"
      "gz" -> "application/gzip"
      "tar" -> "application/x-tar"
      "epub" -> "application/epub+zip"
      "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
      "png" -> "image/png"
      "jpg", "jpeg" -> "image/jpeg"
      "webp" -> "image/webp"
      "gif" -> "image/gif"
      "bmp" -> "image/bmp"
      "mp4" -> "video/mp4"
      "webm" -> "video/webm"
      "mov" -> "video/quicktime"
      "mp3" -> "audio/mpeg"
      "wav" -> "audio/wav"
      "m4a" -> "audio/mp4"
      "ogg" -> "audio/ogg"
      else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
    }
  }

  private fun normalizeMime(rawMime: String, fileName: String): String {
    val base = rawMime.substringBefore(';').trim().lowercase()
    return if (base.isEmpty() || base == "application/octet-stream") {
      mimeFromExtension(fileName)
    } else {
      base
    }
  }

  private fun queryViewMatches(context: Context, uri: Uri, mime: String): Int {
    val probe = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, mime)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val matches = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.packageManager.queryIntentActivities(
        probe,
        PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()),
      )
    } else {
      @Suppress("DEPRECATION")
      context.packageManager.queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY)
    }
    return matches.size
  }

  private fun canResolveViewIntent(context: Context, uri: Uri, mime: String): Boolean =
    queryViewMatches(context, uri, mime) > 0

  private fun canResolveSendIntent(context: Context, uri: Uri, mime: String): Boolean {
    val probe = Intent(Intent.ACTION_SEND).apply {
      type = mime
      putExtra(Intent.EXTRA_STREAM, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val matches = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.packageManager.queryIntentActivities(
        probe,
        PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()),
      )
    } else {
      @Suppress("DEPRECATION")
      context.packageManager.queryIntentActivities(probe, PackageManager.MATCH_DEFAULT_ONLY)
    }
    return matches.isNotEmpty()
  }

  private fun resolveEffectiveMime(context: Context, uri: Uri, rawMime: String, fileName: String): String? {
    val primary = normalizeMime(rawMime, fileName)
    if (canResolveViewIntent(context, uri, primary)) return primary
    val ext = fileName.substringAfterLast('.', "").lowercase()
    val candidates = mutableListOf<String>()
    if (ext in setOf("md", "markdown", "json", "csv", "log", "txt") || primary.startsWith("text/")) {
      candidates.add("text/plain")
    }
    candidates.add("*/*")
    return candidates.firstOrNull { canResolveViewIntent(context, uri, it) }
  }

  /**
   * 为 APK 弹出外部应用选择器（区分于专用的「安装应用」按钮）：
   * 若存在多个可处理 APK MIME 的应用则直接用 APK MIME；否则若通用 MIME 有匹配则使用通配类型
   * 以便用户选择文件管理器、压缩软件或 APK 分析工具。
   */
  private fun openApkWithExternalChooser(
    context: Context,
    file: File,
    fileName: String,
  ): String {
    val uri = buildFileUri(context, file)
    val mime = when {
      queryViewMatches(context, uri, APK_MIME) >= 2 -> APK_MIME
      canResolveViewIntent(context, uri, "*/*") -> "*/*"
      else -> APK_MIME
    }
    val viewIntent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, mime)
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(viewIntent, "选择其他应用打开").apply {
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return runOnMainThreadResult("failed") {
      try {
        context.startActivity(chooser)
        "launched"
      } catch (_: ActivityNotFoundException) {
        "no_app"
      } catch (err: Exception) {
        Log.w(TAG, "openApkWithExternalChooser failed", err)
        "failed"
      }
    }
  }

  /**
   * 标准 Intent.ACTION_VIEW：支持 Android 系统原生「设为默认 / 仅一次」。
   * APK 文件已由「安装应用」入口负责安装，此处走外部应用选择器以支持其他工具打开。
   */
  fun openFileWithDefaultView(
    context: Context,
    rawPath: String,
    rawMime: String,
    displayName: String,
  ): String {
    val file = resolveManagedFile(context, rawPath) ?: return "missing_file"
    val fileName = displayName.trim().ifEmpty { file.name }
    if (fileName.lowercase().endsWith(".apk")) {
      return openApkWithExternalChooser(context, file, fileName)
    }
    val uri = buildFileUri(context, file)
    val effectiveMime = resolveEffectiveMime(context, uri, rawMime, fileName)
    if (effectiveMime == null) {
      YinoNativeUi.showToast(context, "未找到可直接打开此文件的应用，已打开系统分享")
      return if (shareFile(context, file.absolutePath, rawMime, fileName)) "fallback_shared" else "no_app"
    }
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, effectiveMime)
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return runOnMainThreadResult("failed") {
      try {
        context.startActivity(intent)
        "launched"
      } catch (_: ActivityNotFoundException) {
        YinoNativeUi.showToast(context, "未找到可直接打开此文件的应用，已打开系统分享")
        if (shareFile(context, file.absolutePath, rawMime, fileName)) "fallback_shared" else "no_app"
      } catch (err: Exception) {
        Log.w(TAG, "openFileWithDefaultView failed", err)
        "failed"
      }
    }
  }

  /** 每次都弹系统应用选择器（供原生菜单里的「换其他应用打开」使用）。 */
  fun openFileWithChooser(
    context: Context,
    rawPath: String,
    rawMime: String,
    displayName: String,
  ): String {
    val file = resolveManagedFile(context, rawPath) ?: return "missing_file"
    val fileName = displayName.trim().ifEmpty { file.name }
    if (fileName.lowercase().endsWith(".apk")) {
      return openApkWithExternalChooser(context, file, fileName)
    }
    val uri = buildFileUri(context, file)
    val effectiveMime = resolveEffectiveMime(context, uri, rawMime, fileName) ?: "*/*"
    val viewIntent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, effectiveMime)
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(viewIntent, "选择其他应用打开").apply {
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return runOnMainThreadResult("failed") {
      try {
        context.startActivity(chooser)
        "launched"
      } catch (err: Exception) {
        Log.w(TAG, "openFileWithChooser failed", err)
        "failed"
      }
    }
  }

  fun installAttachmentApk(context: Context, rawPath: String): String {
    val file = resolveManagedFile(context, rawPath) ?: return "missing_file"
    if (!file.name.lowercase().endsWith(".apk")) return "missing_file"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      !context.packageManager.canRequestPackageInstalls()
    ) {
      val settings = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.fromParts("package", context.packageName, null),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      runOnMainThreadResult(false) {
        try {
          context.startActivity(settings)
          true
        } catch (_: Exception) {
          YinoNativeUi.openAppSettings(context)
        }
      }
      return "permission_required"
    }
    return runOnMainThreadResult("failed") {
      try {
        val uri = buildFileUri(context, file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, APK_MIME)
          clipData = ClipData.newUri(context.contentResolver, file.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        "launched"
      } catch (err: Exception) {
        Log.w(TAG, "installAttachmentApk failed", err)
        "failed"
      }
    }
  }

  fun shareFile(context: Context, rawPath: String, rawMime: String, displayName: String): Boolean {
    val file = resolveManagedFile(context, rawPath) ?: return false
    val fileName = displayName.trim().ifEmpty { file.name }
    val uri = buildFileUri(context, file)
    val initialMime = normalizeMime(rawMime, fileName)
    val mime = if (fileName.lowercase().endsWith(".apk") && !canResolveSendIntent(context, uri, initialMime)) {
      when {
        canResolveSendIntent(context, uri, "application/octet-stream") -> "application/octet-stream"
        canResolveSendIntent(context, uri, "*/*") -> "*/*"
        else -> initialMime
      }
    } else {
      initialMime
    }
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mime
      putExtra(Intent.EXTRA_STREAM, uri)
      putExtra(Intent.EXTRA_TITLE, fileName)
      putExtra(Intent.EXTRA_SUBJECT, fileName)
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    val chooser = Intent.createChooser(send, "分享文件").apply {
      clipData = ClipData.newUri(context.contentResolver, fileName, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return runOnMainThreadResult(false) {
      try {
        context.startActivity(chooser)
        true
      } catch (err: Exception) {
        Log.w(TAG, "shareFile failed", err)
        false
      }
    }
  }

  fun shareText(context: Context, text: String, title: String): Boolean {
    val clean = text.trim()
    if (clean.isEmpty()) return false
    val send = Intent(Intent.ACTION_SEND).apply {
      type = "text/plain"
      putExtra(Intent.EXTRA_TEXT, clean)
      if (title.isNotBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
    }
    val chooser = Intent.createChooser(send, title.ifBlank { "分享" }).apply {
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return runOnMainThreadResult(false) {
      try {
        context.startActivity(chooser)
        true
      } catch (err: Exception) {
        Log.w(TAG, "shareText failed", err)
        false
      }
    }
  }

  fun openWebUrlCustomTab(context: Context, url: String, dark: Boolean): Boolean {
    val uri = runCatching { Uri.parse(url.trim()) }.getOrNull() ?: return false
    return try {
      val scheme = if (dark) {
        CustomTabsIntent.COLOR_SCHEME_DARK
      } else {
        CustomTabsIntent.COLOR_SCHEME_LIGHT
      }
      val customTab = CustomTabsIntent.Builder()
        .setColorScheme(scheme)
        .setShowTitle(true)
        .setShareState(CustomTabsIntent.SHARE_STATE_ON)
        .build()
      if (context !is Activity) {
        customTab.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      customTab.launchUrl(context, uri)
      true
    } catch (err: Exception) {
      Log.w(TAG, "CustomTabs unavailable, fallback to ACTION_VIEW", err)
      openExternalScheme(context, url)
    }
  }

  fun openExternalScheme(context: Context, url: String): Boolean {
    val uri = runCatching { Uri.parse(url.trim()) }.getOrNull() ?: return false
    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    return try {
      context.startActivity(intent)
      true
    } catch (err: Exception) {
      Log.w(TAG, "openExternalScheme failed", err)
      false
    }
  }

  fun setKeepScreenOn(activity: Activity, enabled: Boolean): Boolean {
    if (activity.isFinishing || activity.isDestroyed) return false
    mainHandler.post {
      if (!activity.isFinishing && !activity.isDestroyed) {
        if (enabled) {
          activity.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
          activity.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
      }
    }
    return true
  }
}
