package com.getcapacitor;

import org.json.JSONArray;
import org.json.JSONObject;

public class JSArray extends JSONArray {
    public JSArray() { super(); }
    public JSArray put(JSONObject value) { return this; }
    public JSArray put(Object value) { return this; }
    public int length() { return 0; }
    public JSONObject optJSONObject(int index) { return null; }
    public String toString() { return "[]"; }
}
