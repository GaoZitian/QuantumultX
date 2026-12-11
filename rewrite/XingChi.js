/******************************

脚本功能：星驰API 每日签到领余额
更新时间：2026-12-11
使用说明：
  1. 打开 Quantumult X，配置好下方 [rewrite_local] 和 [MITM]
  2. 登录 https://xingchiapi.com 后进入个人资料页面
     （页面会请求 /api/v1/user/totp/status，可能带 ?timezone=Asia%2FShanghai 查询参数，不影响匹配）
  3. 脚本抓取 Authorization 头中的 Bearer Token 并保存（首次提示，之后静默更新）
  4. 添加定时任务，每天自动签到
  注意：站点为纯前端 SPA，实际请求走 xingchiapi.com/api/v1（同域相对路径），
        不是 api.xingchiapi.com；MITM 必须包含 xingchiapi.com 才能解密

[rewrite_local]
^https:\/\/xingchiapi\.com\/api\/v1\/user\/totp\/status url script-request-header https://raw.githubusercontent.com/GaoZitian/QuantumultX/main/rewrite/XingChi.js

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

// ============ 抓取 Token（rewrite 脚本触发，profile 页面） ============
const isGetHeader = typeof $request !== "undefined" && $request.headers;

if (isGetHeader) {
  const headers = $request.headers;
  const auth = headers["Authorization"] || headers["authorization"] || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();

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
    if (!token) {
      $notify("星驰公益站", "已保存账号", "暂无已保存的 Token，请先登录 xingchiapi.com/profile");
    } else {
      $notify("星驰公益站", "已保存账号", `Token: ${maskToken(token)}`);
    }
    return $done();
  }

  // 检查是否有 Token
  if (!store.token) {
    $notify("星驰公益站", "无可用 Token", "请先访问 https://xingchiapi.com/profile 并登录");
    return $done();
  }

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

          // 登录失效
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

  // 执行签到
  doCheckin(store.token);
}
