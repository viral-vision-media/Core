package com.getcapacitor;

import org.json.JSONArray;
import org.json.JSONObject;

public class PluginCall {
    public String getString(String name) { return null; }
    public String getString(String name, String fallback) { return null; }
    public Integer getInt(String name) { return null; }
    public int getInt(String name, int fallback) { return 0; }
    public Long getLong(String name) { return null; }
    public long getLong(String name, long fallback) { return 0L; }
    public Boolean getBoolean(String name) { return null; }
    public boolean getBoolean(String name, boolean fallback) { return false; }
    public double getDouble(String name, double fallback) { return 0; }
    public JSONObject getData() { return null; }
    public JSObject getObject(String name) { return null; }
    public JSArray getArray(String name) { return null; }
    public void resolve() { }
    public void resolve(JSObject value) { }
    public void resolve(JSONObject value) { }
    public void resolve(JSONArray value) { }
    public void resolve(String value) { }
    public void reject(String message) { }
    public void reject(String message, String code) { }
    public void reject(String message, String code, Exception e) { }
    public void setKeepAlive(boolean keep) { }
    public void save() { }
    public void release() { }
}
