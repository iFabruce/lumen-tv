# WebView only exposes methods that still carry @JavascriptInterface at
# runtime: R8 full mode strips annotations unless told to keep them.
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault
-keep @interface android.webkit.JavascriptInterface
-keepclassmembers class app.lumen.iptv.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class app.lumen.iptv.RemoteActivity$Api {
    @android.webkit.JavascriptInterface <methods>;
}
