/* 护照上那几枚章 · UI 交互 */
(function () {
  'use strict';

  const C = window.PassportStampsCore;
  const KEY = 'passport-stamps:v1';

  const app = {
    trips: [],

    init() {
      this.load();
      this.render();
      document.getElementById('windowLen').addEventListener('change', () => this.save());
      document.getElementById('limit').addEventListener('change', () => this.save());
      document.getElementById('perEntryMax').addEventListener('input', () => this.save());
      document.getElementById('countMode').addEventListener('change', () => this.save());
      document.getElementById('refDate').addEventListener('change', () => this.save());
      document.getElementById('planEntry').addEventListener('change', () => this.save());
    },

    getParams() {
      return {
        windowLen: document.getElementById('windowLen').value,
        limit: document.getElementById('limit').value,
        countBothDays: document.getElementById('countMode').value === 'both',
        perEntryMax: document.getElementById('perEntryMax').value || null,
        refDate: document.getElementById('refDate').value,
        planEntry: document.getElementById('planEntry').value,
        trips: this.trips
      };
    },

    setParams(p) {
      document.getElementById('windowLen').value = p.windowLen || 180;
      document.getElementById('limit').value = p.limit || 90;
      document.getElementById('perEntryMax').value = p.perEntryMax || '';
      
      // 兼容两种格式：countBothDays (布尔) 或 countMode (字符串)
      if (p.countBothDays !== undefined) {
        document.getElementById('countMode').value = p.countBothDays ? 'both' : 'nights';
      } else if (p.countMode !== undefined) {
        document.getElementById('countMode').value = p.countMode;
      } else {
        document.getElementById('countMode').value = 'both'; // 默认值
      }
      
      document.getElementById('refDate').value = p.refDate || '2026-07-01';
      document.getElementById('planEntry').value = p.planEntry || '2026-07-01';
      this.trips = p.trips || [];
    },

    addTrip(entry = '', exit = '', label = '') {
      this.trips.push({ entry, exit, label: label || `行程 ${this.trips.length + 1}` });
      this.render();
      this.save();
    },

    removeTrip(index) {
      this.trips.splice(index, 1);
      this.render();
      this.save();
    },

    editTrip(index, field, value) {
      this.trips[index][field] = value;
      this.save();
    },

    render() {
      const container = document.getElementById('trips');
      if (this.trips.length === 0) {
        container.innerHTML = '<p style="color:#718096;font-size:14px;padding:12px 0">暂无行程，点击「添加行程」开始</p>';
        return;
      }

      container.innerHTML = this.trips.map((t, i) => `
        <div class="trip">
          <div class="trip-header">
            <input type="text" value="${this.esc(t.label)}" onchange="app.editTrip(${i},'label',this.value)" style="width:200px;font-size:14px;font-weight:600;border:none;background:transparent;padding:2px">
            <button class="btn-remove" onclick="app.removeTrip(${i})">删除</button>
          </div>
          <div class="inline">
            <div>
              <label style="font-size:12px">入境日</label>
              <input type="date" value="${t.entry}" onchange="app.editTrip(${i},'entry',this.value)">
            </div>
            <div>
              <label style="font-size:12px">出境日（留空表示仍在境内）</label>
              <input type="date" value="${t.exit || ''}" onchange="app.editTrip(${i},'exit',this.value)">
            </div>
          </div>
        </div>
      `).join('');
    },

    calculate() {
      const params = this.getParams();
      const result = C.calculate(params);
      this.displayResult(result);
    },

    displayResult(r) {
      const out = document.getElementById('output');
      
      if (r.error) {
        out.innerHTML = `<div class="error"><strong>输入错误</strong><br>${this.esc(r.error)}</div>`;
        return;
      }

      const s = r.summary;
      let html = '';

      // 摘要
      html += `<div class="summary">
        <h3>规则：${this.esc(s.ruleDesc)}</h3>
        <div class="summary-row"><span>计日方式</span><span>${this.esc(s.countMode)}</span></div>
        ${s.perEntryCapDesc ? `<div class="summary-row"><span>单次上限</span><span>${this.esc(s.perEntryCapDesc)}</span></div>` : ''}
        <div class="summary-row"><span>参考日期</span><span>${s.refDate}</span></div>
        <div class="summary-row"><strong>已用 ${s.used} 天</strong><strong>剩余 ${s.remaining} 天</strong></div>
      </div>`;

      // 计划入境结果
      html += `<div class="panel">
        <h2>计划入境：${s.planEntry}</h2>`;
      
      if (r.planResult.maxDays === 0) {
        html += `<div class="warning">❌ 无法在此日期入境：${this.esc(r.planResult.reason)}</div>`;
      } else {
        html += `<div class="success">
          ✅ 最多可停留 <strong>${r.planResult.maxDays} 天</strong><br>
          最晚出境日：${s.planLatestExit || '未知'}<br>
          限制原因：${this.reasonText(r.planResult.reason)}
        </div>`;
      }
      html += `</div>`;

      // 违规检测
      if (r.violations.hasViolation) {
        html += `<div class="panel">
          <h2>⚠️ 违规检测</h2>
          <p style="color:#c53030;margin-bottom:12px">检测到 ${r.violations.violationDays.length} 个违规日期：</p>`;
        r.violations.violationDays.slice(0, 10).forEach(v => {
          html += `<div class="violation">
            ${C.dayToDate(v.day)}：窗口内累计 ${v.count} 天（超出 ${v.excess} 天）
          </div>`;
        });
        if (r.violations.violationDays.length > 10) {
          html += `<p style="font-size:12px;color:#718096">（还有 ${r.violations.violationDays.length - 10} 个违规日期未显示）</p>`;
        }
        html += `</div>`;
      }

      // 额度恢复表
      html += `<div class="panel">
        <h2>额度恢复时间表</h2>
        <table>
          <thead><tr><th>日期</th><th>已用天数</th><th>剩余额度</th></tr></thead>
          <tbody>`;
      r.recovery.forEach(row => {
        html += `<tr>
          <td>${C.dayToDate(row.day)}</td>
          <td>${row.used}</td>
          <td>${row.remaining}</td>
        </tr>`;
      });
      html += `</tbody></table></div>`;

      // 行程列表
      if (r.trips.length > 0) {
        html += `<div class="panel">
          <h2>行程汇总</h2>
          <table>
            <thead><tr><th>标签</th><th>入境日</th><th>出境日</th><th>停留天数</th></tr></thead>
            <tbody>`;
        r.trips.forEach(t => {
          html += `<tr>
            <td>${this.esc(t.label)}</td>
            <td>${t.entryDate}</td>
            <td>${t.exitDate || '（仍在境内）'}</td>
            <td>${t.days !== null ? t.days : '-'}</td>
          </tr>`;
        });
        html += `</tbody></table></div>`;
      }

      out.innerHTML = html;
    },

    reasonText(r) {
      const map = {
        'window_limit': '滚动窗口限制',
        'per_entry_cap': '单次停留上限',
        'next_trip': '下一个行程冲突',
        'overlap_existing': '与现有行程重叠',
        'search_limit': '搜索上限'
      };
      return map[r] || r;
    },

    loadPreset(name) {
      if (name === 'schengen') {
        this.setParams({
          windowLen: 180,
          limit: 90,
          countBothDays: true,
          perEntryMax: null,
          refDate: '2026-07-01',
          planEntry: '2026-07-01',
          trips: [
            { entry: '2026-01-10', exit: '2026-01-24', label: '冬季旅行' },
            { entry: '2026-03-05', exit: '2026-03-19', label: '春季旅行' },
            { entry: '2026-05-20', exit: '2026-06-13', label: '夏季旅行' }
          ]
        });
      } else if (name === 'violation') {
        this.setParams({
          windowLen: 180,
          limit: 90,
          countBothDays: true,
          perEntryMax: null,
          refDate: '2026-07-01',
          planEntry: '2026-07-01',
          trips: [
            { entry: '2026-01-10', exit: '2026-02-28', label: '第一段（50天）' },
            { entry: '2026-03-01', exit: '2026-04-20', label: '第二段（51天）' }
          ]
        });
      } else if (name === 'single') {
        this.setParams({
          windowLen: 365,
          limit: 60,
          countBothDays: true,
          perEntryMax: 30,
          refDate: '2026-07-01',
          planEntry: '2026-07-01',
          trips: []
        });
      }
      this.render();
      this.save();
      this.calculate();
    },

    exportCSV() {
      const params = this.getParams();
      const r = C.calculate(params);
      if (r.error) return alert(r.error);
      
      let csv = 'label,entry,exit,days\n';
      r.trips.forEach(t => {
        csv += `"${t.label}","${t.entryDate}","${t.exitDate || ''}",${t.days || ''}\n`;
      });
      this.download('行程.csv', csv);
    },

    exportMD() {
      const params = this.getParams();
      const r = C.calculate(params);
      if (r.error) return alert(r.error);
      
      let md = `# 护照上那几枚章 · 计算结果\n\n`;
      md += `**规则**：${r.summary.ruleDesc}\n`;
      md += `**计日方式**：${r.summary.countMode}\n`;
      md += `**参考日期**：${r.summary.refDate}\n`;
      md += `**已用 / 剩余**：${r.summary.used} / ${r.summary.remaining} 天\n\n`;
      
      md += `## 计划入境：${r.summary.planEntry}\n\n`;
      md += `最多可停留 **${r.planResult.maxDays} 天**，最晚出境日 ${r.summary.planLatestExit}\n\n`;
      
      if (r.violations.hasViolation) {
        md += `## ⚠️ 违规检测\n\n`;
        md += `检测到 ${r.violations.violationDays.length} 个违规日期\n\n`;
      }
      
      md += `## 行程汇总\n\n`;
      md += `| 标签 | 入境日 | 出境日 | 停留天数 |\n`;
      md += `|------|--------|--------|----------|\n`;
      r.trips.forEach(t => {
        md += `| ${t.label} | ${t.entryDate} | ${t.exitDate || '-'} | ${t.days || '-'} |\n`;
      });
      
      this.download('计算结果.md', md);
    },

    exportJSON() {
      const params = this.getParams();
      const r = C.calculate(params);
      if (r.error) return alert(r.error);
      this.download('结果.json', JSON.stringify(r, null, 2));
    },

    exportPNG() {
      const params = this.getParams();
      const r = C.calculate(params);
      if (r.error) return alert(r.error);
      
      // 创建canvas
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 800;
      const ctx = canvas.getContext('2d');
      
      // 背景
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      
      // 标题
      ctx.fillStyle = '#1a202c';
      ctx.font = 'bold 32px -apple-system, sans-serif';
      ctx.fillText('护照上那几枚章 · 计算结果', 40, 60);
      
      // 规则信息
      ctx.font = '18px -apple-system, sans-serif';
      ctx.fillStyle = '#4a5568';
      let y = 120;
      ctx.fillText(`规则：${r.summary.ruleDesc}`, 40, y);
      y += 35;
      ctx.fillText(`计日方式：${r.summary.countMode}`, 40, y);
      y += 35;
      ctx.fillText(`参考日期：${r.summary.refDate}`, 40, y);
      
      // 额度快照
      y += 60;
      ctx.font = 'bold 24px -apple-system, sans-serif';
      ctx.fillStyle = '#2d3748';
      ctx.fillText('额度快照', 40, y);
      
      y += 45;
      ctx.font = '20px -apple-system, sans-serif';
      ctx.fillStyle = r.summary.remaining > 0 ? '#38a169' : '#e53e3e';
      ctx.fillText(`已用 ${r.summary.used} 天 / 剩余 ${r.summary.remaining} 天`, 40, y);
      
      // 计划入境
      y += 60;
      ctx.font = 'bold 24px -apple-system, sans-serif';
      ctx.fillStyle = '#2d3748';
      ctx.fillText(`计划入境：${r.summary.planEntry}`, 40, y);
      
      y += 45;
      ctx.font = '20px -apple-system, sans-serif';
      ctx.fillStyle = '#1a202c';
      ctx.fillText(`最多可停留 ${r.planResult.maxDays} 天`, 40, y);
      y += 35;
      ctx.fillText(`最晚出境日：${r.summary.planLatestExit}`, 40, y);
      
      // 违规检测
      if (r.violations.hasViolation) {
        y += 60;
        ctx.font = 'bold 24px -apple-system, sans-serif';
        ctx.fillStyle = '#e53e3e';
        ctx.fillText('⚠️ 违规检测', 40, y);
        
        y += 45;
        ctx.font = '20px -apple-system, sans-serif';
        ctx.fillText(`检测到 ${r.violations.violationDays.length} 个违规日期`, 40, y);
      } else {
        y += 60;
        ctx.font = '20px -apple-system, sans-serif';
        ctx.fillStyle = '#38a169';
        ctx.fillText('✓ 未发现违规', 40, y);
      }
      
      // 行程汇总
      y += 60;
      ctx.font = 'bold 24px -apple-system, sans-serif';
      ctx.fillStyle = '#2d3748';
      ctx.fillText('行程汇总', 40, y);
      
      y += 45;
      ctx.font = '16px -apple-system, sans-serif';
      ctx.fillStyle = '#4a5568';
      r.trips.slice(0, 8).forEach(t => {
        ctx.fillText(`${t.label}：${t.entryDate} 至 ${t.exitDate || '(在境内)'} · ${t.days || '-'} 天`, 40, y);
        y += 30;
      });
      
      if (r.trips.length > 8) {
        ctx.fillText(`... 还有 ${r.trips.length - 8} 个行程`, 40, y);
      }
      
      // 底部标注
      ctx.font = '14px -apple-system, sans-serif';
      ctx.fillStyle = '#a0aec0';
      ctx.fillText('生成时间：' + new Date().toLocaleString('zh-CN'), 40, canvas.height - 30);
      
      // 转换为blob并下载
      canvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = '护照计算结果.png';
        a.click();
        URL.revokeObjectURL(url);
      }, 'image/png');
    },

    download(filename, content) {
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    },

    save() {
      const data = {
        windowLen: document.getElementById('windowLen').value,
        limit: document.getElementById('limit').value,
        perEntryMax: document.getElementById('perEntryMax').value,
        countMode: document.getElementById('countMode').value,
        refDate: document.getElementById('refDate').value,
        planEntry: document.getElementById('planEntry').value,
        trips: this.trips
      };
      localStorage.setItem(KEY, JSON.stringify(data));
    },

    load() {
      try {
        const data = JSON.parse(localStorage.getItem(KEY) || '{}');
        if (data.trips) {
          this.setParams(data);
        }
      } catch (e) {
        console.error('Failed to load from localStorage', e);
      }
    },

    esc(str) {
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }
  };

  window.app = app;
  window.addEventListener('DOMContentLoaded', () => app.init());
})();
