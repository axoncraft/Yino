package com.yino.mobile

import android.app.Activity
import android.content.Context

/**
 * 移动端原生能力统一 JNI 门面。
 *
 * 将操作单、确认弹窗、标准 ACTION_VIEW 打开、APK 安装、系统分享、Custom Tabs、
 * 屏幕常亮、原生媒体选择器、原生扫码器与看图/视频/PDF 查看器集中收敛到单一入口。
 */
object YinoNativePlatform {
  @JvmStatic
  fun showActionSheet(context: Context?, specJson: String): String? {
    val activity = context as? Activity ?: return null
    return YinoNativeSheet.showActionSheet(activity, specJson)
  }

  @JvmStatic
  fun showConfirmDialog(context: Context?, specJson: String): Boolean {
    val activity = context as? Activity ?: return false
    return YinoNativeSheet.showConfirmDialog(activity, specJson)
  }

  @JvmStatic
  fun showInputDialog(context: Context?, specJson: String): String? {
    val activity = context as? Activity ?: return null
    return YinoNativeInputDialog.showInputDialog(activity, specJson)
  }

  @JvmStatic
  fun showSnackbar(context: Context?, message: String, actionLabel: String?): Boolean {
    val activity = context as? Activity ?: return false
    return YinoNativeInputDialog.showSnackbar(activity, message, actionLabel)
  }

  @JvmStatic
  fun setKeepScreenOn(context: Context?, enabled: Boolean): Boolean {
    val activity = context as? Activity ?: return false
    return YinoFileOpener.setKeepScreenOn(activity, enabled)
  }

  @JvmStatic
  fun openFileDefault(context: Context?, path: String, mime: String, name: String): String {
    val ctx = context ?: return "missing_file"
    return YinoFileOpener.openFileWithDefaultView(ctx, path, mime, name)
  }

  @JvmStatic
  fun openFileChooser(context: Context?, path: String, mime: String, name: String): String {
    val ctx = context ?: return "missing_file"
    return YinoFileOpener.openFileWithChooser(ctx, path, mime, name)
  }

  @JvmStatic
  fun installAttachmentApk(context: Context?, path: String): String {
    val ctx = context ?: return "missing_file"
    return YinoFileOpener.installAttachmentApk(ctx, path)
  }

  @JvmStatic
  fun shareFile(context: Context?, path: String, mime: String, name: String): Boolean {
    val ctx = context ?: return false
    return YinoFileOpener.shareFile(ctx, path, mime, name)
  }

  @JvmStatic
  fun shareText(context: Context?, text: String, title: String): Boolean {
    val ctx = context ?: return false
    return YinoFileOpener.shareText(ctx, text, title)
  }

  @JvmStatic
  fun openWebUrlCustomTab(context: Context?, url: String, dark: Boolean): Boolean {
    val ctx = context ?: return false
    return YinoFileOpener.openWebUrlCustomTab(ctx, url, dark)
  }

  @JvmStatic
  fun openExternalScheme(context: Context?, url: String): Boolean {
    val ctx = context ?: return false
    return YinoFileOpener.openExternalScheme(ctx, url)
  }

  @JvmStatic
  fun pickMedia(mode: String): String = YinoMediaPicker.pickMediaBlocking(mode)

  @JvmStatic
  fun scanQrCode(): String? = YinoMediaPicker.launchQrScannerBlocking()

  @JvmStatic
  fun openImageViewer(context: Context?, itemsJson: String, initialIndex: Int): Boolean {
    val ctx = context ?: return false
    return YinoImageViewerActivity.launch(ctx, itemsJson, initialIndex)
  }

  @JvmStatic
  fun openVideoPlayer(
    context: Context?,
    url: String,
    title: String,
    localPath: String,
    startMs: Int = 0,
  ): Boolean {
    val ctx = context ?: return false
    return YinoVideoPlayerActivity.launch(ctx, url, title, localPath.ifBlank { null }, startMs)
  }

  @JvmStatic
  fun extractVideoPoster(
    sourceUrl: String,
    localPath: String,
    outputPath: String,
    maxDimPx: Int,
  ): String? = YinoVideoPoster.extract(sourceUrl, localPath, outputPath, maxDimPx)

  @JvmStatic
  fun openPdfViewer(context: Context?, localPath: String, title: String): Boolean {
    val ctx = context ?: return false
    return YinoPdfViewerActivity.launch(ctx, localPath, title)
  }
}
