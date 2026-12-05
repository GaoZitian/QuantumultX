/******************************

脚本功能：MindVideo AI 每日签到领积分
更新说明：2026-12-05
使用说明：
  1. 在 Quantumult X 添加下方 [rewrite_local]、[task_local] 与 [MITM] 配置
  2. 在浏览器打开 https://www.mindvideo.ai/zh/home/ 并登录，点击签到并领取积分由
     /api/checkin/records 请求自动保存 Token（凭证已存在时提示"无需再获取"）
  3. 每天 00:04 自动刷新 Token（若接口返回新 Token）并签到
  4. 手动运行并设置 argument=list=1 可查看认证信息状态

[rewrite_local]
^https:\/\/api-app\.mindvideo\.ai\/api\/.* url script-request-header https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/MindVideo.js

[task_local]
4 0 * * * https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/MindVideo.js, tag=MindVideo签到, img-url=https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/icons/MindVideo.png, enabled=true

[MITM]
hostname = %APPEND% api-app.mindvideo.ai

******************************/

var STORE_KEY = "MindVideo_Checkin_Store";
var API_BASE = "https://api-app.mindvideo.ai";
var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function safeJsonParse(value) {
  try { return JSON.parse(value); } catch (_) { return null; }
}

function getStore() {
  try {
    if (typeof $prefs === "undefined") return {};
    var raw = $prefs.valueForKey(STORE_KEY);
    var data = raw ? safeJsonParse(raw) : null;
    return data && typeof data === "object" ? data : {};
  } catch (e) {
    console.log("[MindVideo] 读取认证信息失败");
    return {};
  }
}

function saveStore(store) {
  try {
    if (typeof $prefs === "undefined") return false;
    return $prefs.setValueForKey(JSON.stringify(store), STORE_KEY);
  } catch (e) {
    console.log("[MindVideo] 保存认证信息失败");
    return false;
  }
}

function safeDecode(value) {
  try { return decodeURIComponent(value); } catch (_) { return value; }
}

function parseArgs(value) {
  var result = {};
  if (!value) return result;
  String(value).split("&").forEach(function (part) {
    var item = part.trim();
    if (!item) return;
    var index = item.indexOf("=");
    var key = index < 0 ? item : item.substring(0, index);
    var val = index < 0 ? "" : item.substring(index + 1);
    result[safeDecode(key)] = safeDecode(val);
  });
  return result;
}

function getHeader(headers, wanted) {
  if (!headers) return "";
  var target = wanted.toLowerCase();
  for (var key in headers) {
    if (Object.prototype.hasOwnProperty.call(headers, key) && key.toLowerCase() === target) {
      return String(headers[key] || "");
    }
  }
  return "";
}

function extractToken(auth) {
  var match = /^Bearer\s+(.+)$/i.exec(String(auth || "").trim());
  return match ? match[1].trim() : "";
}

function mask(value, left, right) {
  var text = String(value || "");
  if (!text) return "未保存";
  if (text.length <= left + right) return "已保存（" + text.length + " 字符）";
  return text.substring(0, left) + "..." + text.substring(text.length - right);
}

function formatDate(timestamp) {
  try {
    return new Date(timestamp).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
  } catch (_) {
    return "未知";
  }
}

function requestMode() {
  return typeof $request !== "undefined" && $request && $request.headers;
}

function captureAuth() {
  var url = String($request.url || "");
  var headers = $request.headers || {};
  var auth = getHeader(headers, "authorization");
  var token = extractToken(auth);

  // 只接受 MindVideo API 域名下的 API 凭证，避免被网页静态请求覆盖。
  if (!/^https:\/\/api-app\.mindvideo\.ai\/api\//i.test(url)) {
    $done({});
    return;
  }
  if (!token) {
    $done({});
    return;
  }

  // 只在"登录态已建立且确定带 Token"的接口上提示，避免任意接口误触发。
  // 选定 /api/checkin/records 的原因：实测 GET 无 token 返回 401、POST 返回 405，
  // 即 GET-only 且必须有登录态；它是 /zh/home 登录后必定拉取的签到状态接口，
  // 命中即等价于"登录成功且新 Token 可用"，比 /api/checkin（GET 恒 405）信号更干净。
  var AUTH_INTENT_PATH = /^https:\/\/api-app\.mindvideo\.ai\/api\/checkin\/records(?:\?|$)/i;
  if (!AUTH_INTENT_PATH.test(url)) {
    console.log("[MindVideo] 非签到状态接口，跳过凭证捕获：" + url);
    $done({});
    return;
  }

  var store = getStore();
  var now = Date.now();
  // 本脚本 rewrite 匹配全部 /api/ 请求，一次开页会命中多个，提示需节流。
  var NOTIFY_COOLDOWN = 5 * 60 * 1000;
  var changed = false;
  if (token && token !== store.token) {
    store.token = token;
    changed = true;
  }
  if (changed) {
    store.updatedAt = now;
    store.notifyAt = now;
    if (saveStore(store)) {
      console.log("[MindVideo] 登录凭证已更新");
      $notify("MindVideo 签到", "认证信息已保存", "定时任务可使用最新 Token");
    } else {
      $notify("MindVideo 签到", "认证信息保存失败", "请检查 Quantumult X 存储权限后刷新网页");
    }
  } else if (store.token && now - (store.notifyAt || 0) > NOTIFY_COOLDOWN) {
    // Token 未变化：提示已存在，避免每次开页都重复"保存成功"造成骚扰。
    store.notifyAt = now;
    saveStore(store);
    console.log("[MindVideo] 凭证未变化，复用已保存 Token");
    $notify("MindVideo 签到", "凭证已存在，无需再获取", "可直接运行定时任务签到");
  }
  $done({});
}

function parseResponse(response) {
  var body = response && response.body ? response.body : "";
  return safeJsonParse(body);
}

function extractData(json) {
  if (!json || typeof json !== "object") return {};
  var data = json.data;
  return data && typeof data === "object" ? data : {};
}

function firstNumber(values) {
  for (var i = 0; i < values.length; i++) {
    if (values[i] === undefined || values[i] === null || values[i] === "") continue;
    if (typeof values[i] !== "string" && typeof values[i] !== "number") continue;
    if (typeof values[i] === "string" && !values[i].trim()) continue;
    var number = Number(values[i]);
    if (isFinite(number)) return number;
  }
  return null;
}

function extractTotalCredits(json) {
  var data = extractData(json);
  var total = data.total && typeof data.total === "object" ? data.total : {};
  // 官网余额是剩余积分，不能使用累计发放的 total_credits 代替。
  return firstNumber([total.remaining_credits]);
}

function extractEarnedCredits(json) {
  var data = extractData(json);
  return firstNumber([data.credits, data.reward_credits, data.rewardCredits, data.points, data.reward]);
}

function getMessage(json) {
  return json ? String(json.message || json.msg || "") : "";
}

function isSuccess(response, json) {
  if (!response || !json) return false;
  var code = json.code;
  return response.statusCode === 200 && (code === 0 || code === "0");
}

function isAlreadyCheckedIn(message) {
  var text = String(message || "");
  if (!text) return false;
  // 覆盖中英文多种"已签到"说法；后端措辞不统一，漏匹配会把已签到误判成失败。
  return /already\s+(?:check(?:ed)?[\s-]?in|sign(?:ed)?[\s-]?in)/i.test(text)
    || /(?:今日|今天|本日)\s*已(?:经)?\s*(?:签到|签过到|打卡|领取)/.test(text)
    || /已(?:签到|签过到|打卡)/.test(text)
    || /(?:重复|重复签到|请勿重复|重复操作|重复请求)/.test(text);
}

function buildHeaders(token) {
  var headers = {
    "Accept": "application/json, text/plain, */*",
    "User-Agent": UA,
    "Origin": "https://www.mindvideo.ai",
    "Referer": "https://www.mindvideo.ai/zh/home/",
    "i-lang": "zh-CN",
    "i-version": "1.0.8"
  };
  if (token) headers.Authorization = "Bearer " + token;

  return headers;
}

function fetchApi(path, method, token) {
  var request = {
    url: API_BASE + path,
    method: method,
    headers: buildHeaders(token)
  };
  if (method === "POST") request.body = "";
  return $task.fetch(request).then(function (response) {
    return { response: response, json: parseResponse(response) };
  });
}

function queryCheckinRecords(token) {
  return fetchApi("/api/checkin/records", "GET", token);
}

function queryCredits(token) {
  return fetchApi("/api/user/credits/stats", "GET", token).catch(function () {
    console.log("[MindVideo] 查询积分失败");
    return null;
  });
}

function refreshToken(currentToken) {
  if (!currentToken) return Promise.resolve("");
  return fetchApi("/api/refresh", "POST", currentToken).then(function (result) {
    var json = result.json;
    var data = extractData(json);
    var token = data.access_token;
    if (isSuccess(result.response, json) && typeof token === "string" && token.trim()) {
      token = token.trim();
      var store = getStore();
      store.token = String(token);
      store.updatedAt = Date.now();
      if (saveStore(store)) {
        console.log("[MindVideo] Token 已刷新并保存");
      } else {
        console.log("[MindVideo] 新 Token 保存失败，仅用于本次任务");
        $notify("MindVideo 签到", "新 Token 保存失败", "本次继续执行；请检查 QX 存储后重新打开网站");
      }
      return token;
    }
    console.log("[MindVideo] 刷新未返回新 Token，继续使用现有 Token");
    return currentToken;
  }).catch(function () {
    console.log("[MindVideo] Token 刷新请求失败，继续使用现有 Token");
    return currentToken;
  });
}

function requireSuccess(result, stage) {
  if (result && isSuccess(result.response, result.json)) return extractData(result.json);
  var status = result && result.response ? result.response.statusCode : "未知";
  var code = result && result.json ? result.json.code : "未知";
  var error = new Error(stage + "失败 | HTTP " + status + " | code=" + code);
  error.loginExpired = status === 401 || code === 20001 || code === "20001";
  throw error;
}

function requireCheckinState(result) {
  var data = requireSuccess(result, "签到状态查询");
  if (typeof data.can_checkin_today !== "boolean") {
    throw new Error("签到状态缺少 can_checkin_today，已停止，避免盲目提交");
  }
  return data;
}

function notifyCheckinState(token, already, stateChanged, balanceBefore, before, after, checkinJson) {
  return queryCredits(token).then(function (result) {
    var total = result && isSuccess(result.response, result.json) ? extractTotalCredits(result.json) : null;
    // 签到积分走 sources.checkin 通道，未必并入 data.total.remaining_credits，
    // 因此余额增长只作辅助佐证，主判据取 can_checkin_today 由 true 翻转为 false。
    var balanceIncreased = balanceBefore !== null && total !== null && total > balanceBefore;
    var confirmed = stateChanged || already;
    var earned = extractEarnedCredits(checkinJson);
    if (earned === null && stateChanged) {
      earned = firstNumber([before.single_checkin_credits]);
    }
    var day = firstNumber([after.current_day]);
    var title;
    if (confirmed) {
      title = already
        ? (balanceIncreased
            ? "今日已签到，积分增加 " + (total - balanceBefore)
            : "今日已签到" + (earned !== null ? "，+" + earned + " 积分" : ""))
        : (balanceIncreased
            ? "签到成功，积分增加 " + (total - balanceBefore)
            : "签到成功" + (earned !== null ? "，+" + earned + " 积分" : ""));
    } else {
      title = "签到请求已提交，未确认到账";
    }
    var detail = total === null ? "剩余积分: 查询失败" : "剩余积分: " + total;
    if (balanceBefore !== null && total !== null) {
      var delta = total - balanceBefore;
      detail += "\n本次余额变化: " + (delta > 0 ? "+" : "") + delta + "（签到积分可能不走余额）";
    }
    if (earned !== null) detail += "\n签到接口返回奖励数: " + earned;
    if (day !== null) detail += "\n签到天数: " + day;
    if (already) detail += "\n服务端提示今日已签到";
    else if (stateChanged) detail += "\n服务端签到状态已更新";
    else detail += "\n服务端未确认签到状态变化，请核对官网积分明细";
    console.log("[MindVideo] " + title + " | " + detail.replace(/\n/g, " | "));
    $notify("MindVideo 签到", title, detail);
  });
}

function runCheckin(token) {
  return Promise.all([queryCheckinRecords(token), queryCredits(token)]).then(function (results) {
    var before = requireCheckinState(results[0]);
    var creditsBefore = results[1];
    var balanceBefore = creditsBefore && isSuccess(creditsBefore.response, creditsBefore.json)
      ? extractTotalCredits(creditsBefore.json)
      : null;

    // can_checkin_today=false 不等于已产生今日签到积分记录；仍调用官网实际签到接口一次。
    if (!before.can_checkin_today) {
      console.log("[MindVideo] 状态接口显示今日不可签到，仍尝试一次签到提交以核实服务端结果");
    }
    return fetchApi("/api/checkin", "POST", token).then(function (checkinResult) {
      var message = getMessage(checkinResult.json);
      var already = checkinResult.response.statusCode === 200 && isAlreadyCheckedIn(message);
      if (!already) requireSuccess(checkinResult, "签到提交");

      return queryCheckinRecords(token).then(function (verified) {
        var after = requireCheckinState(verified);
        return {
          data: after,
          stateChanged: before.can_checkin_today && !after.can_checkin_today
        };
      }).catch(function () {
        return { data: {}, stateChanged: false };
      }).then(function (verified) {
        return notifyCheckinState(token, already, verified.stateChanged, balanceBefore, before, verified.data, checkinResult.json);
      });
    });
  });
}

function showSavedAccount(store) {
  if (!store.token) {
    $notify("MindVideo 签到", "已保存账号", "暂无 Token，请打开 https://www.mindvideo.ai/zh/home/ 并登录后刷新");
    $done();
    return;
  }
  var updated = store.updatedAt ? formatDate(store.updatedAt) : "未知";
  var detail = "更新时间: " + updated + "\nToken: " + mask(store.token, 12, 6);
  $notify("MindVideo 签到", "已保存账号", detail);
  $done();
}

function runScheduledTask() {
  var args = parseArgs(typeof $argument !== "undefined" ? $argument : "");
  var store = getStore();
  if (String(args.list || "").trim() === "1") {
    showSavedAccount(store);
    return;
  }
  if (typeof store.token !== "string" || !store.token.trim()) {
    $notify("MindVideo 签到", "无可用 Token", "请打开 https://www.mindvideo.ai/zh/home/ 并登录后刷新");
    $done();
    return;
  }
  refreshToken(store.token.trim()).then(function (token) {
    return runCheckin(token);
  }).then(function () {
    $done();
  }).catch(function (error) {
    if (error && error.loginExpired) {
      // 与 DeepImg 行为对齐：凭证已失效，清掉以便重新登录时重新捕获。
      var stale = getStore();
      delete stale.token;
      saveStore(stale);
      $notify("MindVideo 签到", "登录失效", "已清除失效凭证，请重新登录 MindVideo 并刷新网页");
    } else {
      // 不输出网络异常对象，避免底层错误携带完整请求头和 Token。
      console.log("[MindVideo] 签到流程未完成，请检查 QX 网络日志");
      $notify("MindVideo 签到", "签到未完成", "接口、签到状态或网络异常；请检查 QX 日志及官网状态后重试");
    }
    $done();
  });
}

if (requestMode()) captureAuth();
else runScheduledTask();
