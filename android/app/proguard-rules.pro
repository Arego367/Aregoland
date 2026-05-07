# Aregoland Android — ProGuard-Regeln
# WebView JavaScript-Bridge nicht obfuskieren — sonst bricht @JavascriptInterface in Release-Builds.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
