package com.yino.mobile

object YinoDeepLinkBridge {
  @Volatile
  private var pendingUri: String? = null

  @JvmStatic
  fun record(uri: String?) {
    if (uri != null && uri.trim().startsWith("yino://")) {
      pendingUri = uri.trim()
    }
  }

  @JvmStatic
  @Synchronized
  fun takePending(): String? {
    val current = pendingUri
    pendingUri = null
    return current
  }
}
