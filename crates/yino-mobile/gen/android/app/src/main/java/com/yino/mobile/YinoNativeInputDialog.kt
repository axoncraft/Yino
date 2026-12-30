package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.DialogInterface
import android.content.res.Configuration
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.util.Log
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * 原生 Material 3 输入弹窗与 Snackbar 轻提示。
 *
 * 复用 Yino 素宣 / 曜石双主题配色，避免重命名与反馈回退简陋 Web 弹窗。
 */
internal object YinoNativeInputDialog {
  private const val TAG = "YinoNativeInputDialog"
  private val mainHandler = Handler(Looper.getMainLooper())

  private fun isDark(context: Context): Boolean {
    val mask = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    return mask == Configuration.UI_MODE_NIGHT_YES
  }

  fun showInputDialog(activity: Activity, specJson: String): String? {
    if (activity.isFinishing || activity.isDestroyed) return null
    if (Looper.myLooper() == Looper.getMainLooper()) {
      Log.w(TAG, "showInputDialog cannot block on main thread")
      return null
    }
    val spec = runCatching { JSONObject(specJson) }.getOrNull() ?: return null
    val title = spec.optClean("title").ifEmpty { "输入内容" }
    val message = spec.optClean("message")
    val initialValue = spec.optClean("initialValue")
    val placeholder = spec.optClean("placeholder")
    val confirmLabel = spec.optClean("confirmLabel").ifEmpty { "确定" }
    val cancelLabel = spec.optClean("cancelLabel").ifEmpty { "取消" }
    val maxLength = spec.optInt("maxLength", 0)

    val latch = CountDownLatch(1)
    val resultRef = AtomicReference<String?>(null)
    val settled = AtomicBoolean(false)
    val finish: (String?) -> Unit = { value ->
      if (settled.compareAndSet(false, true)) {
        resultRef.set(value)
        latch.countDown()
      }
    }

    val posted = mainHandler.post {
      if (activity.isFinishing || activity.isDestroyed) {
        finish(null)
        return@post
      }
      try {
        val dark = isDark(activity)
        val accentColor = if (dark) Color.rgb(228, 226, 220) else Color.rgb(28, 27, 24)
        val textPrimary = if (dark) Color.rgb(243, 241, 236) else Color.rgb(23, 22, 20)
        val textSecondary = if (dark) Color.rgb(176, 171, 161) else Color.rgb(82, 78, 73)

        val container = FrameLayout(activity).apply {
          val padH = dp(activity, 20)
          val padTop = dp(activity, 8)
          setPadding(padH, padTop, padH, 0)
        }
        val input = EditText(activity).apply {
          setText(initialValue)
          setSelection(text.length)
          hint = placeholder
          setTextColor(textPrimary)
          setHintTextColor(textSecondary)
          isSingleLine = true
          if (maxLength > 0) {
            filters = arrayOf(InputFilter.LengthFilter(maxLength))
          }
        }
        container.addView(
          input,
          FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
          ),
        )

        val builder = MaterialAlertDialogBuilder(activity)
          .setTitle(title)
          .setView(container)
          .setPositiveButton(confirmLabel) { _, _ -> finish(input.text?.toString()?.trim()) }
          .setNegativeButton(cancelLabel) { _, _ -> finish(null) }
          .setOnCancelListener { finish(null) }
          .setOnDismissListener { finish(null) }
        if (message.isNotEmpty()) {
          builder.setMessage(message)
        }
        val dialog = builder.create()
        dialog.show()
        dialog.getButton(DialogInterface.BUTTON_POSITIVE)?.setTextColor(accentColor)
      } catch (err: Exception) {
        Log.e(TAG, "showInputDialog failed", err)
        finish(null)
      }
    }
    if (!posted) return null
    return try {
      latch.await()
      resultRef.get()
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
      null
    }
  }

  fun showSnackbar(activity: Activity, message: String, actionLabel: String?): Boolean {
    if (activity.isFinishing || activity.isDestroyed || message.isBlank()) return false
    mainHandler.post {
      if (activity.isFinishing || activity.isDestroyed) return@post
      val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return@post
      val dark = isDark(activity)
      val bar = Snackbar.make(root, message, Snackbar.LENGTH_SHORT)
      bar.setBackgroundTint(if (dark) Color.rgb(36, 36, 32) else Color.rgb(28, 27, 24))
      bar.setTextColor(Color.rgb(243, 241, 236))
      if (!actionLabel.isNullOrBlank()) {
        bar.setActionTextColor(Color.rgb(228, 226, 220))
        bar.setAction(actionLabel) { bar.dismiss() }
      }
      bar.show()
    }
    return true
  }

  private fun JSONObject.optClean(key: String): String =
    if (isNull(key)) "" else optString(key, "").trim()

  private fun dp(context: Context, value: Int): Int =
    (value * context.resources.displayMetrics.density).toInt()
}
