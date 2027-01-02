package com.getcapacitor;

public class Bridge {
    public android.webkit.WebView getWebView() { return null; }
    public void triggerJSEvent(String eventName, String data) { }
    public void eval(String js) { }
}
