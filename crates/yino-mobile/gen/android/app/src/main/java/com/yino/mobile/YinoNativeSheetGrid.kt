package com.yino.mobile

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.bottomsheet.BottomSheetDialog
import org.json.JSONArray
import org.json.JSONObject

/**
 * 原生 4 列圆角卡片宫格底部操作单渲染器，支持可选顶部双列「显示模式」切换卡，
 * 与输入坞「+」托盘保持一致的布局与交互语言。
 */
internal object YinoNativeSheetGrid {
  private const val COLUMNS = 4

  fun buildGridRoot(
    activity: Activity,
    dialog: BottomSheetDialog,
    dark: Boolean,
    title: String,
    subtitle: String,
    badge: String,
    items: JSONArray,
    onSelect: (String?) -> Unit,
  ): View {
    val sheetBg = if (dark) Color.rgb(22, 22, 20) else Color.rgb(247, 247, 246)
    val tileBg = if (dark) Color.rgb(30, 30, 27) else Color.WHITE
    val badgeBg = if (dark) Color.rgb(36, 36, 32) else Color.rgb(238, 237, 235)
    val textPrimary = if (dark) Color.rgb(243, 241, 236) else Color.rgb(23, 22, 20)
    val textSecondary = if (dark) Color.rgb(176, 171, 161) else Color.rgb(82, 78, 73)
    val accentColor = if (dark) Color.rgb(236, 233, 226) else Color.rgb(28, 27, 24)
    val inverseColor = if (dark) Color.rgb(22, 22, 20) else Color.rgb(250, 248, 245)
    val borderColor = if (dark) Color.argb(22, 243, 241, 236) else Color.argb(20, 23, 22, 20)
    val dividerColor = if (dark) Color.argb(56, 243, 241, 236) else Color.argb(32, 23, 22, 20)
    val rippleColor = if (dark) Color.argb(36, 243, 241, 236) else Color.argb(22, 23, 22, 20)
    val errorColor = if (dark) Color.rgb(248, 113, 113) else Color.rgb(180, 35, 24)

    val topRadius = dp(activity, 20).toFloat()
    val root = LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(0, dp(activity, 10), 0, dp(activity, 18))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        setColor(sheetBg)
        cornerRadii = floatArrayOf(
          topRadius, topRadius, topRadius, topRadius,
          0f, 0f, 0f, 0f,
        )
      }
    }

    ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      view.setPadding(0, dp(activity, 10), 0, dp(activity, 18) + bars.bottom)
      insets
    }

    // 顶部拖把条
    root.addView(
      View(activity).apply {
        background = GradientDrawable().apply {
          shape = GradientDrawable.RECTANGLE
          cornerRadius = dp(activity, 2).toFloat()
          setColor(dividerColor)
        }
      },
      LinearLayout.LayoutParams(dp(activity, 36), dp(activity, 4)).apply {
        gravity = Gravity.CENTER_HORIZONTAL
        bottomMargin = dp(activity, 10)
      },
    )

    // 紧凑头部：文件场景保留类型角标，会话菜单场景纯标题 + 关闭键
    val header = LinearLayout(activity).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(activity, 16), dp(activity, 2), dp(activity, 8), dp(activity, 12))
    }

    if (badge.isNotEmpty()) {
      val badgeView = TextView(activity).apply {
        text = badge.take(4).uppercase()
        setTextColor(textPrimary)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        gravity = Gravity.CENTER
        maxLines = 1
        background = GradientDrawable().apply {
          shape = GradientDrawable.RECTANGLE
          cornerRadius = dp(activity, 10).toFloat()
          setColor(badgeBg)
          setStroke(1, borderColor)
        }
      }
      header.addView(
        badgeView,
        LinearLayout.LayoutParams(dp(activity, 40), dp(activity, 40)).apply {
          marginEnd = dp(activity, 12)
        },
      )
    }

    val titleCol = LinearLayout(activity).apply {
      orientation = LinearLayout.VERTICAL
    }
    titleCol.addView(
      TextView(activity).apply {
        text = title
        setTextColor(textPrimary)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, if (badge.isNotEmpty()) 14f else 16f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.MIDDLE
      },
    )
    if (subtitle.isNotEmpty()) {
      titleCol.addView(
        TextView(activity).apply {
          text = subtitle
          setTextColor(textSecondary)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
          maxLines = 1
          ellipsize = TextUtils.TruncateAt.END
          setPadding(0, dp(activity, 2), 0, 0)
        },
      )
    }
    header.addView(
      titleCol,
      LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
    )

    val closeSize = dp(activity, 44)
    val closeBtn = ImageView(activity).apply {
      setImageResource(R.drawable.ic_sheet_close)
      imageTintList = ColorStateList.valueOf(textSecondary)
      scaleType = ImageView.ScaleType.CENTER_INSIDE
      val pad = dp(activity, 11)
      setPadding(pad, pad, pad, pad)
      contentDescription = "关闭"
      isClickable = true
      isFocusable = true
      background = RippleDrawable(
        ColorStateList.valueOf(rippleColor),
        null,
        GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE) },
      )
      setOnClickListener {
        onSelect(null)
        dialog.dismiss()
      }
    }
    header.addView(closeBtn, LinearLayout.LayoutParams(closeSize, closeSize))
    root.addView(header)

    val validItems = mutableListOf<JSONObject>()
    for (index in 0 until items.length()) {
      val item = items.optJSONObject(index) ?: continue
      val id = item.optClean("id")
      val label = item.optClean("label")
      if (id.isNotEmpty() && label.isNotEmpty()) {
        validItems.add(item)
      }
    }

    val modeItems = validItems.filter { it.optClean("section") == "mode" }
    val resetItem = validItems.firstOrNull { it.optClean("section") == "mode_reset" }
    val gridItems = validItems.filter {
      val section = it.optClean("section")
      section != "mode" && section != "mode_reset"
    }

    // 顶部双列模式切换卡
    if (modeItems.isNotEmpty()) {
      val modeHeader = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(activity, 16), 0, dp(activity, 16), dp(activity, 8))
      }
      modeHeader.addView(
        TextView(activity).apply {
          text = "显示模式"
          setTextColor(textSecondary)
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        },
        LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
      )
      if (resetItem != null) {
        val resetId = resetItem.optClean("id")
        val resetLabel = resetItem.optClean("label").ifEmpty { "恢复默认" }
        modeHeader.addView(
          TextView(activity).apply {
            text = resetLabel
            setTextColor(textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(activity, 8), dp(activity, 4), dp(activity, 8), dp(activity, 4))
            isClickable = true
            isFocusable = true
            background = RippleDrawable(
              ColorStateList.valueOf(rippleColor),
              null,
              GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(activity, 6).toFloat()
                setColor(Color.WHITE)
              },
            )
            setOnClickListener {
              performTick(it)
              onSelect(resetId)
              dialog.dismiss()
            }
          },
        )
      }
      root.addView(modeHeader)

      val modeRow = LinearLayout(activity).apply {
        orientation = LinearLayout.HORIZONTAL
        setPadding(dp(activity, 14), 0, dp(activity, 14), 0)
      }
      val cardGap = dp(activity, 10)
      val cardRadius = dp(activity, 14).toFloat()
      val strokeSelected = dp(activity, 2).coerceAtLeast(3)
      modeItems.forEachIndexed { idx, item ->
        val id = item.optClean("id")
        val label = item.optClean("label")
        val itemSub = item.optClean("subtitle")
        val iconKey = item.optClean("icon")
        val selected = item.optBoolean("selected", false)

        val card = LinearLayout(activity).apply {
          orientation = LinearLayout.VERTICAL
          minimumHeight = dp(activity, 68)
          gravity = Gravity.CENTER_VERTICAL
          setPadding(dp(activity, 12), dp(activity, 10), dp(activity, 12), dp(activity, 10))
          isClickable = true
          isFocusable = true
          if (!dark) elevation = dp(activity, 1).toFloat()
          val shapeDrawable = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cardRadius
            setColor(tileBg)
            setStroke(if (selected) strokeSelected else 1, if (selected) accentColor else borderColor)
          }
          val maskDrawable = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = cardRadius
            setColor(Color.WHITE)
          }
          background = RippleDrawable(ColorStateList.valueOf(rippleColor), shapeDrawable, maskDrawable)
          attachPressScale(this, 0.96f)
          setOnClickListener {
            performTick(it)
            onSelect(id)
            dialog.dismiss()
          }
        }

        val topLine = LinearLayout(activity).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
        }
        topLine.addView(
          ImageView(activity).apply {
            setImageResource(resolveIconRes(iconKey))
            imageTintList = ColorStateList.valueOf(if (selected) accentColor else textSecondary)
            scaleType = ImageView.ScaleType.FIT_CENTER
          },
          LinearLayout.LayoutParams(dp(activity, 18), dp(activity, 18)).apply {
            marginEnd = dp(activity, 6)
          },
        )
        topLine.addView(
          TextView(activity).apply {
            text = label
            setTextColor(textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.create(
              Typeface.DEFAULT,
              if (selected) Typeface.BOLD else Typeface.NORMAL,
            )
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
          },
          LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        if (selected) {
          topLine.addView(
            TextView(activity).apply {
              text = "✓"
              setTextColor(accentColor)
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
              typeface = Typeface.DEFAULT_BOLD
            },
          )
        }
        card.addView(topLine)

        if (itemSub.isNotEmpty()) {
          card.addView(
            TextView(activity).apply {
              text = itemSub
              setTextColor(textSecondary)
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
              maxLines = 1
              ellipsize = TextUtils.TruncateAt.END
              setPadding(0, dp(activity, 4), 0, 0)
            },
          )
        }

        modeRow.addView(
          card,
          LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            if (idx > 0) marginStart = cardGap
          },
        )
      }
      root.addView(modeRow)
    }

    // 4 列圆角卡片宫格
    if (gridItems.isNotEmpty()) {
      if (modeItems.isNotEmpty()) {
        root.addView(
          TextView(activity).apply {
            text = "会话工具"
            setTextColor(textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(dp(activity, 16), dp(activity, 14), dp(activity, 16), dp(activity, 6))
          },
        )
      }

      val gridContainer = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(activity, 14), dp(activity, 2), dp(activity, 14), dp(activity, 4))
      }

      val tileGap = dp(activity, 10)
      val tileRadius = dp(activity, 16).toFloat()
      val rows = gridItems.chunked(COLUMNS)
      rows.forEachIndexed { rowIndex, rowItems ->
        val rowLayout = LinearLayout(activity).apply {
          orientation = LinearLayout.HORIZONTAL
          gravity = Gravity.CENTER_VERTICAL
        }
        for (col in 0 until COLUMNS) {
          val lp = LinearLayout.LayoutParams(0, dp(activity, 82), 1f).apply {
            if (col > 0) marginStart = tileGap
          }
          val item = rowItems.getOrNull(col)
          if (item == null) {
            rowLayout.addView(View(activity), lp)
            continue
          }
          val id = item.optClean("id")
          val label = item.optClean("label")
          val iconKey = item.optClean("icon")
          val tileBadge = item.optClean("badge")
          val danger = item.optBoolean("danger", false)
          val disabled = item.optBoolean("disabled", false)

          val tile = FrameLayout(activity).apply {
            isClickable = !disabled
            isFocusable = !disabled
            alpha = if (disabled) 0.45f else 1f
            if (!dark) elevation = dp(activity, 1).toFloat()
            val shapeDrawable = GradientDrawable().apply {
              shape = GradientDrawable.RECTANGLE
              cornerRadius = tileRadius
              setColor(tileBg)
              setStroke(1, borderColor)
            }
            val maskDrawable = GradientDrawable().apply {
              shape = GradientDrawable.RECTANGLE
              cornerRadius = tileRadius
              setColor(Color.WHITE)
            }
            background = RippleDrawable(ColorStateList.valueOf(rippleColor), shapeDrawable, maskDrawable)
            if (!disabled) {
              attachPressScale(this, 0.95f)
              setOnClickListener {
                performTick(it)
                onSelect(id)
                dialog.dismiss()
              }
            }
          }

          val content = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(activity, 6), dp(activity, 10), dp(activity, 6), dp(activity, 10))
          }
          content.addView(
            ImageView(activity).apply {
              setImageResource(resolveIconRes(iconKey))
              imageTintList = ColorStateList.valueOf(if (danger) errorColor else textPrimary)
              scaleType = ImageView.ScaleType.FIT_CENTER
            },
            LinearLayout.LayoutParams(dp(activity, 24), dp(activity, 24)).apply {
              bottomMargin = dp(activity, 8)
            },
          )
          content.addView(
            TextView(activity).apply {
              text = label
              setTextColor(if (danger) errorColor else textSecondary)
              setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
              typeface = Typeface.create(Typeface.DEFAULT, Typeface.NORMAL)
              gravity = Gravity.CENTER
              maxLines = 1
              ellipsize = TextUtils.TruncateAt.END
            },
          )
          tile.addView(
            content,
            FrameLayout.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT,
              ViewGroup.LayoutParams.MATCH_PARENT,
            ),
          )

          if (tileBadge.isNotEmpty()) {
            tile.addView(
              TextView(activity).apply {
                text = tileBadge
                setTextColor(inverseColor)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
                typeface = Typeface.DEFAULT_BOLD
                gravity = Gravity.CENTER
                minWidth = dp(activity, 18)
                setPadding(dp(activity, 5), 0, dp(activity, 5), 0)
                background = GradientDrawable().apply {
                  shape = GradientDrawable.RECTANGLE
                  cornerRadius = dp(activity, 9).toFloat()
                  setColor(accentColor)
                }
              },
              FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(activity, 18),
                Gravity.TOP or Gravity.END,
              ).apply {
                topMargin = dp(activity, 6)
                marginEnd = dp(activity, 6)
              },
            )
          }

          rowLayout.addView(tile, lp)
        }
        gridContainer.addView(
          rowLayout,
          LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
          ).apply {
            if (rowIndex > 0) topMargin = tileGap
          },
        )
      }

      root.addView(gridContainer)
    }

    return root
  }

  private fun attachPressScale(view: View, downScale: Float) {
    view.setOnTouchListener { v, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN ->
          v.animate().scaleX(downScale).scaleY(downScale).setDuration(80).start()
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
          v.animate().scaleX(1f).scaleY(1f).setDuration(120).start()
      }
      false
    }
  }

  private fun performTick(view: View) {
    val haptic = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      HapticFeedbackConstants.CLOCK_TICK
    } else {
      HapticFeedbackConstants.KEYBOARD_TAP
    }
    view.performHapticFeedback(haptic)
  }

  private fun resolveIconRes(key: String): Int = when (key) {
    "install" -> R.drawable.ic_sheet_install
    "read" -> R.drawable.ic_sheet_read
    "preview" -> R.drawable.ic_sheet_preview
    "open_external" -> R.drawable.ic_sheet_open_external
    "share" -> R.drawable.ic_sheet_share
    "download" -> R.drawable.ic_sheet_download
    "refresh" -> R.drawable.ic_sheet_refresh
    "trash" -> R.drawable.ic_sheet_trash
    "qr" -> R.drawable.ic_sheet_qr
    "everyday" -> R.drawable.ic_sheet_everyday
    "engineering" -> R.drawable.ic_sheet_engineering
    "metrics" -> R.drawable.ic_sheet_metrics
    "goals" -> R.drawable.ic_sheet_goals
    "subagents" -> R.drawable.ic_sheet_subagents
    "jobs" -> R.drawable.ic_sheet_jobs
    else -> R.drawable.ic_sheet_file
  }

  private fun JSONObject.optClean(key: String): String =
    if (isNull(key)) "" else optString(key, "").trim()

  private fun dp(context: Context, value: Int): Int =
    (value * context.resources.displayMetrics.density).toInt()
}
