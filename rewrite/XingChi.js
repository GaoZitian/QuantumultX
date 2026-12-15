/******************************

脚本功能：星驰API 每日签到领余额
更新时间：2026-12-15
使用说明：
  1. 打开 Quantumult X，配置好下方 [rewrite_local] 和 [MITM]
  2. 登录 https://xingchiapi.com 后进入个人资料页面
     （页面会请求 /api/v1/user/totp/status，可能带 ?timezone=Asia%2FShanghai 查询参数，不影响匹配）
  3. 脚本抓取 Authorization 头中的 Bearer Token 并保存（首次提示，之后静默更新）
  4. 添加定时任务，每天自动签到
  注意：站点为纯前端 SPA，实际请求走 xingchiapi.com/api/v1（同域相对路径），
        不是 api.xingchiapi.com；MITM 必须包含 xingchiapi.com 才能解密
  注意：脚本使用 refresh_token 自动续期，登录后请完整走一遍「登录 → 个人资料页」，
        使前端拿到 refresh_token；此后 access_token 过期会自动换新，无需重新登录
  注意：登录接口带 Turnstile 人机验证，脚本无法自动重登，refresh_token 是唯一续期途径

[rewrite_local]
^https:\/\/xingchiapi\.com\/api\/v1\/user\/totp\/status url script-request-header https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/XingChi.js
^https:\/\/xingchiapi\.com\/api\/v1\/auth\/refresh url script-request-body https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/XingChi.js
^https:\/\/xingchiapi\.com\/api\/v1\/auth\/login url script-response-body https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/XingChi.js

[task_local]
4 0 * * * https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/XingChi.js, tag=星驰签到, enabled=true

查看已保存账号（可选）
4 0 * * * https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/XingChi.js, tag=星驰查看账号, enabled=true, argument=list=1

[MITM]
hostname = %APPEND% xingchiapi.com

******************************/

const STORE_KEY = "XingChi_Checkin_Store";
const API_BASE = "https://api.xingchiapi.com/api/v1";

function safeJsonParse(str) {
  try { return JSON.parse(str); } catch (_) { return null; }
}

function getStore() {
  try {
    if (typeof $prefs === "undefined") return {};
    const raw = $prefs.valueForKey(STORE_KEY);
    if (!raw) return {};
    const obj = safeJsonParse(raw);
    return (obj && typeof obj === "object") ? obj : {};
  } catch (e) {
    console.log("[XingChi] 读取存储失败:", e);
    return {};
  }
}

function saveStore(store) {
  try {
    if (typeof $prefs === "undefined") return false;
    return $prefs.setValueForKey(JSON.stringify(store), STORE_KEY);
  } catch (e) {
    console.log("[XingChi] 保存存储失败:", e);
    return false;
  }
}

function parseArgs(str) {
  const out = {};
  if (!str) return out;
  const s = String(str).trim();
  if (!s) return out;
  for (const part of s.split("&")) {
    const seg = part.trim();
    if (!seg) continue;
    const idx = seg.indexOf("=");
    if (idx === -1) { out[decodeURIComponent(seg)] = ""; }
    else { out[decodeURIComponent(seg.slice(0, idx))] = decodeURIComponent(seg.slice(idx + 1)); }
  }
  return out;
}

function maskToken(t) {
  if (!t) return "";
  return t.substring(0, 12) + "..." + t.substring(t.length - 6);
}

// ============ 抓取 Token / refresh_token（rewrite 脚本触发） ============
// 三种触发入口：
// 1) script-request-header (totp/status)      → 从 Authorization 抓 Bearer token
// 2) script-request-body  (/auth/refresh)     → 从请求体抓 refresh_token
// 3) script-response-body (/auth/login)       → 从登录响应抓 access_token + refresh_token
const isGetHeader = typeof $request !== "undefined" && $request.headers;
const isLoginResponse = typeof $response !== "undefined" && $request && /\/api\/v1\/auth\/login/.test($request.url || "");

if (isLoginResponse) {
  // 登录响应原始 body 为包壳结构：{ code:0, message:..., data: { access_token, refresh_token, expires_in, user } }
  // （前端 n 实例的响应拦截器会 `e.data = t.data` 解壳，
  //   但 QX 的 script-response-body 拿到的是未解壳的原始 body，需自行解壳）
  const respBody = $response && $response.body ? $response.body : "";
  const obj = safeJsonParse(respBody);
  const inner = obj && obj.data && typeof obj.data === "object" ? obj.data : obj;
  const accessToken = inner ? inner.access_token : null;
  const refreshToken = inner ? inner.refresh_token : null;
  if (accessToken) {
    const store = getStore();
    const hadToken = !!store.token;
    store.token = accessToken;
    if (refreshToken) store.refresh_token = refreshToken;
    saveStore(store);
    console.log(`[XingChi] 已从登录响应保存 access_token${refreshToken ? " 和 refresh_token" : ""}`);
    if (!hadToken) {
      $notify("星驰公益站", "Token 已获取", "已保存登录凭证，定时任务将自动签到");
    }
  } else {
    const keys = obj ? Object.keys(obj).join(",") : "parse_failed";
    console.log(`[XingChi] 登录响应中未找到 access_token，顶层 keys=${keys}` + (inner && inner !== obj ? `, data keys=${Object.keys(inner).join(",")}` : ""));
  }
  return $done({});
} else if (isGetHeader) {
  const headers = $request.headers;
  const auth = headers["Authorization"] || headers["authorization"] || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();

  // 命中 /auth/refresh 的 script-request-body：从请求体抓 refresh_token
  // 前端 401 自动刷新时会 POST /auth/refresh，body = {"refresh_token":"..."}
  if ($request.url && /\/api\/v1\/auth\/refresh/.test($request.url)) {
    const body = $request.body || "";
    const bodyObj = safeJsonParse(body);
    if (bodyObj && bodyObj.refresh_token) {
      const store = getStore();
      const isNew = store.refresh_token !== bodyObj.refresh_token;
      store.refresh_token = bodyObj.refresh_token;
      if (!store.token) store.token = token;
      saveStore(store);
      if (isNew) {
        console.log("[XingChi] 已捕获 refresh_token 并保存");
      }
    }
    return $done({});
  }

  if (!token) {
    return $done({});
  }

  const store = getStore();
  const isFirst = !store.token;
  store.token = token;
  saveStore(store);

  if (isFirst) {
    console.log("[XingChi] Token 已获取并保存");
    $notify("星驰公益站", "Token 已获取", "已保存登录凭证，定时任务将自动签到");
  } else {
    // 静默更新：token 已存在，不打扰，仅刷新存储
    console.log("[XingChi] Token 已静默更新");
  }
  $done({});
} else {
  // ============ 定时签到 / 查看账号 ============
  const args = parseArgs(typeof $argument !== "undefined" ? $argument : "");
  const store = getStore();

  // 查看已保存账号
  if (String(args.list || "").trim() === "1") {
    const token = store.token;
    const rt = store.refresh_token;
    if (!token && !rt) {
      $notify("星驰公益站", "已保存账号", "暂无已保存的 Token，请先登录 xingchiapi.com/profile");
    } else {
      const parts = [];
      if (token) parts.push(`Token: ${maskToken(token)}`);
      if (rt) parts.push(`refresh: ${maskToken(rt)}`);
      $notify("星驰公益站", "已保存账号", parts.join("\n"));
    }
    return $done();
  }

  // 检查是否有 Token（只有 refresh_token 也能自愈，下方 refreshIfNeeded 会换出新 token）
  if (!store.token && !store.refresh_token) {
    $notify("星驰公益站", "无可用 Token", "请先访问 https://xingchiapi.com/profile 并登录");
    return $done();
  }

  // ============ refresh_token 续期（MindVideo.js 模式） ============
  // 有 refresh_token 时，签到前先调 /auth/refresh 换新 access_token，避免两天过期
  const refreshIfNeeded = () => {
    const st = getStore();
    if (!st.refresh_token) {
      // 无 refresh_token：直接原逻辑签到（旧 token 可能仍有效）
      console.log("[XingChi] 无 refresh_token，直接签到");
      return Promise.resolve({ token: st.token, usedRefresh: false });
    }
    return $task.fetch({
      url: `${API_BASE}/auth/refresh`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/plain, */*",
        "Origin": "https://xingchiapi.com",
        "Referer": "https://xingchiapi.com/",
      },
      body: JSON.stringify({ refresh_token: st.refresh_token }),
    }).then((resp) => {
      const statusCode = resp.statusCode;
      const body = resp.body || "";
      const data = safeJsonParse(body);
      if (statusCode === 200 && data && (data.code === 0 || data.code === "0") && data.data) {
        const d = data.data;
        const newToken = d.access_token;
        const newRt = d.refresh_token || st.refresh_token;
        if (newToken) {
          const s2 = getStore();
          s2.token = newToken;
          if (newRt) s2.refresh_token = newRt;
          saveStore(s2);
          console.log("[XingChi] refresh_token 续期成功，已更新 token");
          return Promise.resolve({ token: newToken, usedRefresh: true });
        }
      }
      // refresh_token 已失效：服务端返回 401 / REFRESH_TOKEN_INVALID
      const reason = data && data.reason;
      if (statusCode === 401 || reason === "REFRESH_TOKEN_INVALID") {
        console.log(`[XingChi] refresh_token 已失效 | HTTP ${statusCode} | ${body.substring(0, 120)}`);
        const s2 = getStore();
        delete s2.refresh_token;
        saveStore(s2);
        // refresh_token 失效且无 token 可用 → 只能重新登录
        if (!s2.token) {
          $notify("星驰公益站", "无可用 Token", "请先访问 https://xingchiapi.com/profile 并登录");
          return Promise.resolve({ token: null, usedRefresh: false });
        }
      } else {
        console.log(`[XingChi] refresh 未成功 | HTTP ${statusCode} | ${body.substring(0, 120)}`);
      }
      // refresh 失败：回退到旧 token（若仍有效则签到成功）
      return Promise.resolve({ token: st.token, usedRefresh: false });
    }, () => {
      // 网络错误：回退旧 token
      return Promise.resolve({ token: st.token, usedRefresh: false });
    });
  };

  // 执行签到
  const doCheckin = (token) => {
    // 先查签到状态
    $task.fetch({
      url: `${API_BASE}/user/checkin`,
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/json",
      },
    }).then((statusResp) => {
      const statusData = safeJsonParse(statusResp.body);
      const statusInfo = statusData?.data || {};
      // 状态字段在 data.status 内（claimed_today / amount / total_count）
      const status = statusInfo.status || statusInfo;
      const claimedToday = status.claimed_today === true;
      const amount = Number(status.amount) || 0;

      // 已签到：不重复提交，直接提示
      if (claimedToday) {
        console.log(`[XingChi] 今日已签到 | 奖励 ${amount}`);
        $notify("星驰公益站", "今日已签到", "");
        return $done();
      }

      // 未签到：执行签到
      $task.fetch({
        url: `${API_BASE}/user/checkin`,
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json",
          "Accept": "application/json, text/plain, */*",
          "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
          "Origin": "https://xingchiapi.com",
          "Referer": "https://xingchiapi.com/",
        },
        body: "{}",
      }).then(
        (resp) => {
          const statusCode = resp.statusCode;
          const body = resp.body || "";
          const data = safeJsonParse(body);

          if (!data) {
            console.log(`[XingChi] 解析失败 | HTTP ${statusCode} | ${body.substring(0, 200)}`);
            $notify("星驰公益站", "响应解析失败", "");
            return $done();
          }

          const code = data.code;
          const message = data.message || "";
          const d = data.data || {};
          const postStatus = d.status || {};

          // 签到成功（code=0，data.amount 是本次奖励，new_balance 是签到后总余额）
          if (statusCode === 200 && (code === 0 || code === "0")) {
            const earned = Number(d.amount) || Number(postStatus.amount) || Number(amount) || 0;
            const newBalance = Number(d.new_balance);
            console.log(`[XingChi] 签到成功 | +${earned}余额 | 总余额${newBalance}`);
            const detail = `获得 ${earned} 余额 总余额 ${newBalance}`;
            $notify("星驰公益站", "签到成功", detail);
            return $done();
          }

          // 已签到（服务端明确返回或 status.claimed_today=true）
          if (statusCode === 200 && (postStatus.claimed_today === true || message.includes("already") || message.includes("已签到") || d.reason === "CHECKIN_ALREADY_CLAIMED" || code === "CHECKIN_ALREADY_CLAIMED")) {
            console.log(`[XingChi] 今日已签到 | ${message}`);
            $notify("星驰公益站", "今日已签到", "");
            return $done();
          }

          // 登录失效（第 4 条保持原样：删除 token 并提示重新登录）
          if (statusCode === 401 || statusCode === 403 || code === "UNAUTHORIZED" || code === 20001) {
            console.log(`[XingChi] 登录失效 | HTTP ${statusCode} | code=${code}`);
            $notify("星驰公益站", "登录失效", "Token 已过期，请重新登录 xingchiapi.com/profile");
            const s = getStore();
            delete s.token;
            saveStore(s);
            return $done();
          }

          console.log(`[XingChi] 签到失败 | HTTP ${statusCode} | code=${code} | ${message}`);
          $notify("星驰公益站", "签到失败", "");
          return $done();
        },
        (reason) => {
          const err = reason?.error ? String(reason.error) : String(reason || "");
          console.log(`[XingChi] 网络错误 | ${err}`);
          $notify("星驰公益站", "网络错误", "");
          return $done();
        }
      );
    }).catch(() => {
      $notify("星驰公益站", "网络错误", "");
      return $done();
    });
  };

  // 先尝试续期（若有 refresh_token），再用（可能已更新的）token 签到
  refreshIfNeeded().then(({ token }) => {
    // refresh_token 失效且无 token 可用时已提示，直接结束
    if (!token) return $done();
    doCheckin(token);
  });
}
