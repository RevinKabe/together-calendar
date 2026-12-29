package local.together;

import org.json.*;
import java.util.*;
import java.time.LocalDate;
import java.nio.charset.StandardCharsets;

// Mirrors nearby/records.js for merges when there is no WebView running.
final class Records {
    static final int LIMIT = 8 * 1024 * 1024;
    private static final String UUID_RE = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
    static void require(boolean valid) {
        if (!valid) throw new IllegalArgumentException("Invalid calendar data");
    }
    static String field(JSONObject obj, String name, int max) throws JSONException {
        Object raw = obj.get(name);
        require(raw instanceof String && ((String)raw).length() <= max);
        return (String)raw;
    }
    static JSONObject clean(JSONObject r) throws JSONException {
        JSONObject clock = r.getJSONObject("clock"), sorted = new JSONObject();
        require(clock.length() > 0 && clock.length() <= 128);
        TreeSet<String> keys = new TreeSet<>();
        for (Iterator<String> it = clock.keys(); it.hasNext();) keys.add(it.next());
        for (String id : keys) {
            Object value = clock.get(id);
            require(id.matches(UUID_RE) && (value instanceof Integer || value instanceof Long));
            long n = ((Number)value).longValue();
            require(n > 0 && n <= 1000000000000L);
            sorted.put(id,n);
        }
        JSONObject out = new JSONObject().put("clock",sorted);
        if (r.get("value") == JSONObject.NULL) return out.put("value",JSONObject.NULL);
        JSONObject v = r.getJSONObject("value");
        String kind = field(v,"kind",5), title = field(v,"title",160), day = field(v,"day",10),
               time = field(v,"time",5), notes = field(v,"notes",2000), color = field(v,"color",5);
        require(!title.trim().isEmpty() && v.get("done") instanceof Boolean && color.matches("blue|pink|gold|green"));
        boolean done = v.getBoolean("done");
        require(kind.equals("task") ? time.isEmpty() : kind.equals("event") && !done && !day.isEmpty());
        if (!day.isEmpty()) require(day.matches("[1-9]\\d{3}-\\d\\d-\\d\\d") && LocalDate.parse(day).toString().equals(day));
        if (!time.isEmpty()) require(time.matches("([01]\\d|2[0-3]):[0-5]\\d"));
        return out.put("value",new JSONObject().put("kind",kind).put("title",title).put("day",day)
            .put("time",time).put("notes",notes).put("color",color).put("done",done));
    }
    private static boolean covers(JSONObject a, JSONObject b) throws JSONException {
        JSONObject x = a.getJSONObject("clock"), y = b.getJSONObject("clock");
        for (Iterator<String> it=y.keys();it.hasNext();) {
            String id = it.next();
            if (x.optLong(id,0) < y.getLong(id)) return false;
        }
        return true;
    }
    static String merge(String current, String input) throws JSONException {
        JSONObject all = new JSONObject(current), incoming = new JSONObject(input);
        for (Iterator<String> it = incoming.keys(); it.hasNext();) {
            String id = it.next();
            JSONArray rows = incoming.getJSONArray(id);
            require(id.matches(UUID_RE) && rows.length() > 0 && rows.length() <= 16);
            List<JSONObject> heads = new ArrayList<>();
            JSONArray old = all.optJSONArray(id);
            if (old != null) for (int j=0;j<old.length();j++) heads.add(old.getJSONObject(j));
            for (int j=0;j<rows.length();j++) {
                JSONObject next = clean(rows.getJSONObject(j));
                boolean known = false;
                for (Iterator<JSONObject> h=heads.iterator();h.hasNext();) {
                    JSONObject head = h.next();
                    if (covers(head,next)) {
                        if (covers(next,head)) require(head.get("value").toString().equals(next.get("value").toString()));
                        known = true;
                        break;
                    }
                    if (covers(next,head)) h.remove();
                }
                if (!known) heads.add(next);
            }
            require(heads.size() <= 16);
            heads.sort(Comparator.comparing(o -> o.optJSONObject("clock").toString()));
            all.put(id,new JSONArray(heads));
        }
        String result = all.toString();
        require(result.getBytes(StandardCharsets.UTF_8).length <= LIMIT);
        return result;
    }
}
