/* 护照上那几枚章 · 核心计算引擎
 * 滚动窗口停留天数计算：在「任意 W 天内累计不超过 L 天」规则下，
 * 计算最大连续停留、违规检测、额度快照、最早入境日等。
 */
(function (global) {
  'use strict';

  // ========== 日期工具 ==========
  const EPOCH = new Date('1970-01-01T00:00:00Z');
  
  function dateToDay(dateStr) {
    // YYYY-MM-DD → day number (距 1970-01-01 的天数)
    const d = new Date(dateStr + 'T00:00:00Z');
    if (isNaN(d.getTime())) return null;
    return Math.floor((d - EPOCH) / 86400000);
  }

  function dayToDate(dayNum) {
    // day number → YYYY-MM-DD
    const d = new Date(EPOCH.getTime() + dayNum * 86400000);
    return d.toISOString().slice(0, 10);
  }

  function parseDate(str) {
    if (!str || typeof str !== 'string') return null;
    const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const dn = dateToDay(str);
    if (dn === null) return null;
    // 验证往返一致
    if (dayToDate(dn) !== str) return null;
    return dn;
  }

  // ========== 行程处理 ==========
  function tripToDays(entryDay, exitDay, countBothDays) {
    // 将一次行程转换为 Set<dayNumber>
    // countBothDays=true: [entry, exit] 都算
    // countBothDays=false: [entry, exit) 只算过夜，出境日不算
    const days = new Set();
    if (entryDay == null) return days;
    const lastDay = (exitDay == null) ? entryDay : (countBothDays ? exitDay : exitDay - 1);
    for (let d = entryDay; d <= lastDay; d++) {
      days.add(d);
    }
    return days;
  }

  function allTripDays(trips, countBothDays, refDay) {
    // 所有行程的并集；exit=null 视为仍在境内，取 refDay
    const all = new Set();
    trips.forEach(function (t) {
      const e = t.entry;
      const x = (t.exit == null && refDay != null) ? refDay : t.exit;
      const days = tripToDays(e, x, countBothDays);
      days.forEach(function (d) { all.add(d); });
    });
    return all;
  }

  // ========== 滚动窗口逻辑 ==========
  function countInWindow(allDays, refDay, windowLen) {
    // 计算 [refDay - windowLen + 1, refDay] 窗口内的停留天数
    let cnt = 0;
    const start = refDay - windowLen + 1;
    for (let d = start; d <= refDay; d++) {
      if (allDays.has(d)) cnt++;
    }
    return cnt;
  }

  function maxConsecutiveStay(entryDay, allDaysExisting, windowLen, limit, perEntryMax, existingTrips, countBothDays) {
    // 从 entryDay 入境，最多能连续停留几天？
    // 返回 { maxDays, latestExit, reason, details }
    // reason: 'window_limit' | 'per_entry_cap' | 'next_trip' | 'search_limit'
    
    if (entryDay == null) return { maxDays: 0, latestExit: null, reason: 'invalid_entry', details: null };
    
    // 检查是否与现有行程重叠
    for (const t of existingTrips) {
      if (t.entry == null) continue;
      const tExit = t.exit == null ? entryDay + 365 : t.exit; // exit=null 视为远期
      if (entryDay >= t.entry && entryDay <= tExit) {
        return { maxDays: 0, latestExit: null, reason: 'overlap_existing', details: { trip: t } };
      }
    }
    
    // 找下一个行程的入境日（作为硬边界）
    let nextTripEntry = null;
    for (const t of existingTrips) {
      if (t.entry != null && t.entry > entryDay) {
        if (nextTripEntry == null || t.entry < nextTripEntry) {
          nextTripEntry = t.entry;
        }
      }
    }
    
    const searchLimit = 400; // 防止无限循环
    let maxDays = 0;
    let latestExit = null;
    let limitReason = null;
    let limitDetails = null;
    
    for (let len = 0; len <= searchLimit; len++) {
      const exitDay = entryDay + len;
      
      // 单次停留上限
      if (perEntryMax != null && len + 1 > perEntryMax) {
        limitReason = 'per_entry_cap';
        limitDetails = { cap: perEntryMax };
        break;
      }
      
      // 下一个行程边界
      if (nextTripEntry != null && exitDay >= nextTripEntry) {
        limitReason = 'next_trip';
        limitDetails = { nextEntry: nextTripEntry };
        break;
      }
      
      // 检查这一天的窗口是否会超标
      // 新增的天是 [entryDay, exitDay]（countBothDays=true）或 [entryDay, exitDay)
      const newDayEnd = countBothDays ? exitDay : exitDay - 1;
      if (newDayEnd < entryDay) {
        // len=0 且不计出境日，实际没有停留
        maxDays = 0;
        latestExit = entryDay;
        continue;
      }
      
      // 合并现有+新增天数
      const combined = new Set(allDaysExisting);
      for (let d = entryDay; d <= newDayEnd; d++) {
        combined.add(d);
      }
      
      // 检查新增的每一天的窗口是否违规
      let violates = false;
      for (let checkDay = entryDay; checkDay <= exitDay; checkDay++) {
        const cnt = countInWindow(combined, checkDay, windowLen);
        if (cnt > limit) {
          violates = true;
          limitReason = 'window_limit';
          limitDetails = { violationDay: checkDay, count: cnt, limit: limit };
          break;
        }
      }
      
      if (violates) break;
      
      // 此长度可行
      maxDays = len + 1;
      latestExit = exitDay;
    }
    
    if (limitReason == null && maxDays === searchLimit + 1) {
      limitReason = 'search_limit';
      limitDetails = { searchLimit: searchLimit };
    }
    
    return { maxDays, latestExit, reason: limitReason, details: limitDetails };
  }

  function findViolations(allDays, windowLen, limit) {
    // 检测现有行程中哪些日期的窗口超标
    // 返回 { hasViolation, violationDays: [{day, count}] }
    const violations = [];
    const dayList = Array.from(allDays).sort((a, b) => a - b);
    
    dayList.forEach(function (d) {
      const cnt = countInWindow(allDays, d, windowLen);
      if (cnt > limit) {
        violations.push({ day: d, count: cnt, excess: cnt - limit });
      }
    });
    
    return {
      hasViolation: violations.length > 0,
      violationDays: violations
    };
  }

  function quotaSnapshot(refDay, allDays, windowLen, limit) {
    // 截至 refDay 的额度快照
    const used = countInWindow(allDays, refDay, windowLen);
    const remaining = Math.max(0, limit - used);
    
    // 找最近一次「额度全清」的日期（窗口内天数 = 0）
    let lastClearDay = null;
    for (let d = refDay; d >= refDay - windowLen - 365; d--) {
      const c = countInWindow(allDays, d, windowLen);
      if (c === 0) {
        lastClearDay = d;
        break;
      }
    }
    
    return { refDay, used, remaining, limit, lastClearDay };
  }

  function earliestEntry(desiredDays, allDaysExisting, windowLen, limit, perEntryMax, startDay, existingTrips, countBothDays) {
    // 要停留 desiredDays 天，从 startDay 开始往后找，最早能在哪天入境？
    // 返回 { found, entryDay, exitDay, reason }
    
    if (desiredDays > limit) {
      return { found: false, entryDay: null, exitDay: null, reason: 'exceeds_limit' };
    }
    
    if (perEntryMax != null && desiredDays > perEntryMax) {
      return { found: false, entryDay: null, exitDay: null, reason: 'exceeds_per_entry_cap' };
    }
    
    const searchHorizon = 730; // 最多往后搜 2 年
    for (let offset = 0; offset <= searchHorizon; offset++) {
      const candidateEntry = startDay + offset;
      const result = maxConsecutiveStay(candidateEntry, allDaysExisting, windowLen, limit, perEntryMax, existingTrips, countBothDays);
      
      if (result.reason === 'overlap_existing') continue; // 跳过重叠日期
      
      if (result.maxDays >= desiredDays) {
        const exitDay = candidateEntry + desiredDays - 1;
        return { found: true, entryDay: candidateEntry, exitDay: exitDay, maxAllowed: result.maxDays };
      }
    }
    
    return { found: false, entryDay: null, exitDay: null, reason: 'not_found_within_horizon', searchHorizon };
  }

  function recoveryTable(refDay, allDays, windowLen, limit, offsets) {
    // 额度恢复时间表：refDay + offsets[i] 各时点的可用额度
    return offsets.map(function (off) {
      const d = refDay + off;
      const snap = quotaSnapshot(d, allDays, windowLen, limit);
      return { offset: off, day: d, used: snap.used, remaining: snap.remaining };
    });
  }

  // ========== 主计算函数 ==========
  function calculate(params) {
    // 输入验证
    const errors = [];
    
    // 规则参数
    const windowLen = parseInt(params.windowLen, 10);
    const limit = parseInt(params.limit, 10);
    const countBothDays = !!params.countBothDays;
    const perEntryMax = params.perEntryMax ? parseInt(params.perEntryMax, 10) : null;
    
    if (isNaN(windowLen) || windowLen < 30 || windowLen > 730) {
      errors.push('窗口长度必须在 30–730 天之间');
    }
    if (isNaN(limit) || limit < 1 || limit > windowLen) {
      errors.push('天数上限必须在 1 到窗口长度之间');
    }
    if (perEntryMax != null && (isNaN(perEntryMax) || perEntryMax < 1 || perEntryMax > limit)) {
      errors.push('单次停留上限必须在 1 到累计上限之间');
    }
    
    // 参考日期与计划入境日
    const refDateStr = params.refDate || '2026-07-01';
    const refDay = parseDate(refDateStr);
    if (refDay == null) {
      errors.push('参考日期格式错误');
    }
    
    const planEntryStr = params.planEntry || refDateStr;
    const planEntryDay = parseDate(planEntryStr);
    if (planEntryDay == null) {
      errors.push('计划入境日格式错误');
    }
    
    // 解析行程
    const trips = (params.trips || []).map(function (t, i) {
      const e = parseDate(t.entry);
      const x = t.exit ? parseDate(t.exit) : null;
      if (e == null) {
        errors.push('行程 ' + (i + 1) + ' 入境日格式错误');
      }
      if (t.exit && x == null) {
        errors.push('行程 ' + (i + 1) + ' 出境日格式错误');
      }
      if (e != null && x != null && x < e) {
        errors.push('行程 ' + (i + 1) + ' 出境日早于入境日');
      }
      return { entry: e, exit: x, label: t.label || ('行程 ' + (i + 1)) };
    });
    
    // 检查重叠
    for (let i = 0; i < trips.length; i++) {
      for (let j = i + 1; j < trips.length; j++) {
        const ti = trips[i], tj = trips[j];
        if (ti.entry == null || tj.entry == null) continue;
        const ei = ti.exit == null ? refDay + 365 : ti.exit;
        const ej = tj.exit == null ? refDay + 365 : tj.exit;
        // 判断是否重叠：两区间有交集
        if (Math.max(ti.entry, tj.entry) <= Math.min(ei, ej)) {
          errors.push('行程「' + ti.label + '」与「' + tj.label + '」重叠');
        }
      }
    }
    
    if (errors.length > 0) {
      return { error: errors.join('；') };
    }
    
    // 计算所有已停留天数
    const allDays = allTripDays(trips, countBothDays, refDay);
    
    // 参考日期快照
    const snapshot = quotaSnapshot(refDay, allDays, windowLen, limit);
    
    // 计划入境的最大停留
    const planResult = maxConsecutiveStay(planEntryDay, allDays, windowLen, limit, perEntryMax, trips, countBothDays);
    
    // 违规检测
    const violations = findViolations(allDays, windowLen, limit);
    
    // 额度恢复表
    const recovery = recoveryTable(refDay, allDays, windowLen, limit, [0, 7, 14, 30, 60, 90]);
    
    // 最早入境日（假设想停 30 天）
    const desiredStay = 30;
    const earliest = earliestEntry(desiredStay, allDays, windowLen, limit, perEntryMax, refDay, trips, countBothDays);
    
    return {
      params: {
        windowLen,
        limit,
        countBothDays,
        perEntryMax,
        refDate: refDateStr,
        refDay,
        planEntry: planEntryStr,
        planEntryDay
      },
      trips: trips.map(function (t) {
        return {
          entry: t.entry,
          exit: t.exit,
          label: t.label,
          entryDate: dayToDate(t.entry),
          exitDate: t.exit ? dayToDate(t.exit) : null,
          days: t.exit ? (countBothDays ? t.exit - t.entry + 1 : t.exit - t.entry) : null
        };
      }),
      snapshot,
      planResult,
      violations,
      recovery,
      earliest,
      summary: {
        ruleDesc: '任意 ' + windowLen + ' 天内累计不超过 ' + limit + ' 天',
        countMode: countBothDays ? '入境日和出境日都计入' : '只算过夜数（出境日不算）',
        perEntryCapDesc: perEntryMax ? ('单次停留上限 ' + perEntryMax + ' 天') : '无单次停留上限',
        refDate: refDateStr,
        used: snapshot.used,
        remaining: snapshot.remaining,
        planEntry: planEntryStr,
        planMaxDays: planResult.maxDays,
        planLatestExit: planResult.latestExit ? dayToDate(planResult.latestExit) : null,
        hasViolation: violations.hasViolation,
        violationCount: violations.violationDays.length
      }
    };
  }

  // ========== 导出 ==========
  const API = {
    dateToDay: dateToDay,
    dayToDate: dayToDate,
    parseDate: parseDate,
    tripToDays: tripToDays,
    allTripDays: allTripDays,
    countInWindow: countInWindow,
    maxConsecutiveStay: maxConsecutiveStay,
    findViolations: findViolations,
    quotaSnapshot: quotaSnapshot,
    earliestEntry: earliestEntry,
    recoveryTable: recoveryTable,
    calculate: calculate
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  } else {
    global.PassportStampsCore = API;
  }

})(typeof window !== 'undefined' ? window : global);
