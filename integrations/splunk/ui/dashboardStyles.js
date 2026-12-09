// Scoped styles travel in the remote JS bundle; no host stylesheet changes.
export const dashboardStyles = `
.a1-splunk{max-width:1120px;color:#172338;font-family:inherit;padding-bottom:24px}
.a1-splunk *{box-sizing:border-box}
.a1-splunk .sp-heading{display:flex;align-items:center;justify-content:space-between;gap:24px;flex-wrap:wrap;margin-bottom:26px}
.a1-splunk .sp-eyebrow{font-size:11px;letter-spacing:.11em;text-transform:uppercase;font-weight:700;color:#5d6c80;margin:0 0 9px}
.a1-splunk h1{font-size:27px;letter-spacing:-.6px;line-height:1.25;font-weight:650;margin:0 0 9px;color:#14233a}
.a1-splunk .sp-subtitle{font-size:14px;color:#5d6c80;margin:0;line-height:1.6}
.a1-splunk .sp-actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.a1-splunk .sp-button{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid #ccd5e0;border-radius:6px;padding:10px 14px;min-height:40px;background:white;color:#34445b;font:inherit;font-size:13px;font-weight:600;text-decoration:none;cursor:pointer;white-space:nowrap}
.a1-splunk .sp-button:hover:not(:disabled){background:#f0f5fc;border-color:#9baec7}
.a1-splunk .sp-button:focus-visible,.a1-splunk a:focus-visible{outline:3px solid #92bcff;outline-offset:3px}
.a1-splunk .sp-button.sp-primary{background:#0337a1;border-color:#0337a1;color:#fff}
.a1-splunk .sp-button.sp-primary:hover:not(:disabled){background:#1d59d3;border-color:#1d59d3}
.a1-splunk .sp-button:disabled{opacity:.5;cursor:not-allowed}
.a1-splunk .sp-overflow{position:relative}
.a1-splunk .sp-icon-button{padding:10px;min-width:40px}
.a1-splunk .sp-overflow-panel{position:absolute;right:0;top:calc(100% + 7px);z-index:10;min-width:160px;padding:6px;border:1px solid #dce3ec;border-radius:8px;background:#fff;box-shadow:0 8px 24px #1723381a}
.a1-splunk .sp-overflow-panel .sp-button{width:100%;justify-content:flex-start;border-color:transparent}
.a1-splunk .sp-panel{background:#fff;border:1px solid #dce3ec;border-radius:9px}
.a1-splunk .sp-status{padding:21px 23px;display:flex;gap:18px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:18px}
.a1-splunk .sp-route{display:flex;align-items:center;gap:12px}
.a1-splunk .sp-app-icon{width:40px;height:40px;display:grid;place-items:center;border-radius:9px;background:#eef4ff;color:#0337a1;flex-shrink:0}
.a1-splunk .sp-route-name{font-size:14px;font-weight:650;display:flex;align-items:center;gap:9px}
.a1-splunk .sp-route-detail{font-size:12px;color:#637187;margin:5px 0 0;line-height:1.5}
.a1-splunk .sp-badge{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:600;border-radius:20px;padding:7px 11px;background:#edf3ff;color:#234f9b;white-space:nowrap}
.a1-splunk .sp-badge.sp-paused{background:#f1f3f6;color:#647084}
.a1-splunk .sp-dot{width:6px;height:6px;border-radius:50%;background:currentColor}
.a1-splunk .sp-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:18px}
.a1-splunk .sp-grid.sp-dashboard-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
.a1-splunk .sp-metric{padding:22px;min-width:0}
.a1-splunk .sp-label{font-size:12px;font-weight:600;color:#637187;display:flex;align-items:center;gap:8px;margin:0 0 16px}
.a1-splunk .sp-number{font-size:36px;font-weight:650;letter-spacing:-1px;line-height:1.1;margin:0 0 10px;font-variant-numeric:tabular-nums}
.a1-splunk .sp-date{font-size:21px;font-weight:600;line-height:1.35;margin:0 0 7px;letter-spacing:-.4px;font-variant-numeric:tabular-nums}
.a1-splunk .sp-hint{font-size:12px;line-height:1.5;color:#637187;margin:0}
.a1-splunk .sp-clear{color:#327051;display:inline-flex;align-items:center;gap:5px}
.a1-splunk .sp-operations{padding:22px 23px;margin-bottom:18px}
.a1-splunk h2{font-size:14px;font-weight:650;line-height:1.5;margin:0;color:#26374e}
.a1-splunk .sp-panel-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:19px}
.a1-splunk .sp-link{color:#0337a1;text-decoration:none;font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:6px}
.a1-splunk .sp-link:hover{text-decoration:underline}
.a1-splunk .sp-detail-row{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;padding:13px 0;border-top:1px solid #edf0f5;font-size:13px;line-height:1.6}
.a1-splunk .sp-detail-label{color:#637187;flex-shrink:0}
.a1-splunk .sp-detail-value{text-align:right;overflow-wrap:anywhere;min-width:0}
.a1-splunk .sp-verification{padding:20px 23px;background:#f3f7fe;border-color:#d8e4f5}
.a1-splunk .sp-verification p{color:#56677e;font-size:13px;line-height:1.65;margin:7px 0 14px;max-width:760px}
.a1-splunk .sp-search-instructions{color:#56677e;font-size:13px;line-height:1.65;margin:0 0 14px;padding-left:22px;max-width:820px}
.a1-splunk .sp-search-instructions li+li{margin-top:5px}
.a1-splunk .sp-search{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.a1-splunk .sp-search code{font-size:12px;overflow-wrap:anywhere;color:#29496e;line-height:1.7}
.a1-splunk .sp-footer{display:flex;gap:12px;justify-content:space-between;flex-wrap:wrap;font-size:11px;color:#748196;margin-top:15px;line-height:1.6}
.a1-splunk .sp-notice{padding:12px 15px;border:1px solid #cfe3d7;border-radius:6px;background:#f1f8f4;color:#315e46;font-size:13px;line-height:1.6;margin-bottom:18px;overflow-wrap:anywhere}
.a1-splunk .sp-notice.sp-error{border-color:#efcfce;background:#fff5f4;color:#963e38}
.a1-splunk .sp-error-text{color:#a34038}
@media(max-width:1050px){.a1-splunk .sp-date{font-size:18px}.a1-splunk .sp-metric{padding:18px}}
@media(max-width:760px){.a1-splunk .sp-grid{grid-template-columns:1fr}.a1-splunk .sp-heading{gap:18px}.a1-splunk h1{font-size:24px}.a1-splunk .sp-metric{min-height:126px}.a1-splunk .sp-detail-row{flex-direction:column;gap:3px}.a1-splunk .sp-detail-value{text-align:left}.a1-splunk .sp-status,.a1-splunk .sp-operations,.a1-splunk .sp-verification{padding:18px}}
@media(max-width:760px){.a1-splunk .sp-grid.sp-dashboard-metrics{grid-template-columns:1fr}}
`;
