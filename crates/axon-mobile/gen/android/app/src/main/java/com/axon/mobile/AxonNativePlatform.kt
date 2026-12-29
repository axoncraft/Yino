package com.axon.mobile

import android.app.Activity
import android.content.Context

/**
 * 移动端原生能力统一 JNI 门面。
 *
 * 将操作单、确认弹窗、标准 ACTION_VIEW 打开、APK 安装、系统分享、Custom Tabs、
 * 屏幕常亮、原生媒体选择器、原生扫码器与看图/视频/PDF 查看器集中收敛到单一入口。
 */
object AxonNativePlatform {
  @JvmStatic
  fun showActionSheet(context: Context?, specJson: String): String? {
    val activity = context as? Activity ?: return null
    return AxonNativeSheet.showActionSheet(activity, specJson)
  }

  @JvmStatic
  fun showConfirmDialog(context: Context?, specJson: String): Boolean {
    val activity = context as? Activity ?: return false
    return AxonNativeSheet.showConfirmDialog(activity, specJson)
  }

  @JvmStatic
  fun setKeepScreenOn(context: Context?, enabled: Boolean): Boolean {
    val activity = context as? Activity ?: return false
    return AxonFileOpener.setKeepScreenOn(activity, enabled)
  }

  @JvmStatic
  fun openFileDefault(context: Context?, path: String, mime: String, name: String): String {
    val ctx = context ?: return "missing_file"
    return AxonFileOpener.openFileWithDefaultView(ctx, path, mime, name)
  }

  @JvmStatic
  fun openFileChooser(context: Context?, path: String, mime: String, name: String): String {
    val ctx = context ?: return "missing_file"
    return AxonFileOpener.openFileWithChooser(ctx, path, mime, name)
  }

  @JvmStatic
  fun installAttachmentApk(context: Context?, path: String): String {
    val ctx = context ?: return "missing_file"
    return AxonFileOpener.installAttachmentApk(ctx, path)
  }

  @JvmStatic
  fun shareFile(context: Context?, path: String, mime: String, name: String): Boolean {
    val ctx = context ?: return false
    return AxonFileOpener.shareFile(ctx, path, mime, name)
  }

  @JvmStatic
  fun shareText(context: Context?, text: String, title: String): Boolean {
    val ctx = context ?: return false
    return AxonFileOpener.shareText(ctx, text, title)
  }

  @JvmStatic
  fun openWebUrlCustomTab(context: Context?, url: String, dark: Boolean): Boolean {
    val ctx = context ?: return false
    return AxonFileOpener.openWebUrlCustomTab(ctx, url, dark)
  }

  @JvmStatic
  fun openExternalScheme(context: Context?, url: String): Boolean {
    val ctx = context ?: return false
    return AxonFileOpener.openExternalScheme(ctx, url)
  }

  @JvmStatic
  fun pickMedia(mode: String): String = AxonMediaPicker.pickMediaBlocking(mode)

  @JvmStatic
  fun scanQrCode(): String? = AxonMediaPicker.launchQrScannerBlocking()

  @JvmStatic
  fun openImageViewer(context: Context?, itemsJson: String, initialIndex: Int): Boolean {
    val ctx = context ?: return false
    return AxonImageViewerActivity.launch(ctx, itemsJson, initialIndex)
  }

  @JvmStatic
  fun openVideoPlayer(context: Context?, url: String, title: String, localPath: String): Boolean {
    val ctx = context ?: return false
    return AxonVideoPlayerActivity.launch(ctx, url, title, localPath.ifBlank { null })
  }

  @JvmStatic
  fun openPdfViewer(context: Context?, localPath: String, title: String): Boolean {
    val ctx = context ?: return false
    return AxonPdfViewerActivity.launch(ctx, localPath, title)
  }
}
