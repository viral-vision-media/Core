package com.getcapacitor;

import android.app.Activity;
import android.content.Context;

/** Minimal stand-in for Capacitor's Plugin (scripts/check-java.sh compiles the app's Java against it). */
public class Plugin {
    public Context getContext() { return null; }
    public Activity getActivity() { return null; }
    public Bridge getBridge() { return null; }
    public void log(String message) { }
}
