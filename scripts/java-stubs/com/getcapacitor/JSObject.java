package com.getcapacitor;

import org.json.JSONObject;

public class JSObject extends JSONObject {
    public JSObject() { super(); }
    public JSObject put(String name, Object value) { return this; }
    public JSObject put(String name, boolean value) { return this; }
    public JSObject put(String name, int value) { return this; }
    public JSObject put(String name, long value) { return this; }
    public JSObject put(String name, double value) { return this; }
    public JSObject put(String name, String value) { return this; }
    public boolean has(String name) { return false; }
}
