export const screenStyles = `
.a1-splunk .sp-form-section{padding:23px;margin-bottom:18px}
.a1-splunk .sp-forwarding-schedule{flex-basis:100%;min-width:0;border-top:1px solid #edf0f5;padding-top:18px}
.a1-splunk .sp-section-title{display:flex;align-items:center;gap:13px;margin-bottom:24px}
.a1-splunk .sp-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 26px}
.a1-splunk .sp-field{min-width:0}
.a1-splunk .sp-field-wide{grid-column:1/-1}
.a1-splunk .sp-org-list{border:1px solid #cad4e1;border-radius:6px;background:#fff;max-height:260px;overflow-y:auto;padding:4px}
.a1-splunk .sp-org-option{display:flex;align-items:center;gap:12px;padding:12px;border-radius:4px;cursor:pointer}
.a1-splunk .sp-org-option:hover,.a1-splunk .sp-org-option:focus-within{background:#f2f6ff}
.a1-splunk .sp-org-option:has(input:checked){background:#edf3ff}
.a1-splunk .sp-org-option input{appearance:auto;width:18px;height:18px;flex-shrink:0;margin:0;accent-color:#0337a1;cursor:pointer}
.a1-splunk .sp-org-option input:focus-visible{outline:3px solid #92bcff;outline-offset:3px}
.a1-splunk .sp-org-name{display:block;font-size:13px;font-weight:600;color:#26374e}
.a1-splunk .sp-org-id{display:block;font-size:12px;color:#637187;margin-top:3px;overflow-wrap:anywhere}
.a1-splunk .sp-org-empty{padding:12px}
.a1-splunk .sp-event-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr));gap:4px;border:1px solid #cad4e1;border-radius:6px;padding:4px;margin-bottom:8px}
.a1-splunk .sp-event-controls{margin:0 0 10px}
.a1-splunk .sp-org-controls{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px}
.a1-splunk .sp-org-controls>.sp-hint{margin-right:auto}
.a1-splunk .sp-org-controls .sp-button{min-height:32px;padding:6px 10px;font-size:12px}
.a1-splunk .sp-input[aria-invalid="true"]{border-color:#a34038}
.a1-splunk .sp-field>label{display:block;font-size:13px;font-weight:600;color:#35445b;margin-bottom:8px}
.a1-splunk .sp-required{color:#8b443d}
.a1-splunk .sp-input{width:100%;min-height:42px;border:1px solid #cad4e1;border-radius:6px;background:#fff;padding:10px 12px;font:inherit;font-size:13px;color:#26374e;box-shadow:none}
.a1-splunk .sp-input:focus{outline:3px solid #dae8ff;outline-offset:1px;border-color:#5c88cc}
.a1-splunk .sp-input:disabled{background:#f5f7fa;color:#758198}
.a1-splunk .sp-input::placeholder{color:#8792a2}
.a1-splunk .sp-field>.sp-hint{margin-top:7px}
.a1-splunk .sp-secret-note{display:flex;gap:5px;align-items:center;margin-top:5px;color:#327051}
.a1-splunk .sp-validation{border-top:1px solid #edf0f5;padding-top:19px;margin-top:24px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.a1-splunk .sp-validation .sp-notice{flex-basis:100%;margin:0}
.a1-splunk .sp-validation>.sp-hint{flex:1;min-width:180px}
.a1-splunk .sp-settings-footer{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:4px 0 12px}
.a1-splunk .sp-monospace{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.a1-splunk .sp-toggle-label{display:inline-flex;align-items:center;gap:10px;font-size:13px;font-weight:600;cursor:pointer;color:#35445b}
.a1-splunk .sp-toggle{appearance:none;width:38px;height:22px;position:relative;flex-shrink:0;border-radius:14px;background:#a5b0c0;border:1px solid #929fb1;margin:0;cursor:pointer;transition:background .15s}
.a1-splunk .sp-toggle:before{content:'';position:absolute;width:16px;height:16px;top:2px;left:2px;background:white;border-radius:50%;transition:transform .15s}
.a1-splunk .sp-toggle:checked{background:#0337a1;border-color:#0337a1}
.a1-splunk .sp-toggle:checked:before{transform:translateX(16px)}
.a1-splunk .sp-toggle:focus-visible{outline:3px solid #92bcff;outline-offset:3px}
.a1-splunk .sp-toggle:disabled{opacity:.5;cursor:not-allowed}
.a1-splunk .sp-history-card{overflow:hidden}
.a1-splunk .sp-table-toolbar{padding:19px 22px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;border-bottom:1px solid #e8edf4}
.a1-splunk .sp-filter{display:flex;gap:10px;align-items:center;font-size:12px;color:#637187}
.a1-splunk .sp-filter select{width:auto;min-width:135px;min-height:36px;padding:7px 10px}
.a1-splunk .sp-table-scroll{overflow-x:auto}
.a1-splunk .sp-table{width:100%;border-collapse:collapse;font-size:13px;text-align:left;white-space:nowrap}
.a1-splunk .sp-table th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#6b7890;font-weight:600;background:#f8fafd;padding:13px 18px;border-bottom:1px solid #e8edf4}
.a1-splunk .sp-table td{padding:17px 18px;border-bottom:1px solid #edf0f5;vertical-align:middle}
.a1-splunk .sp-table tbody tr:last-child td{border-bottom:0}
.a1-splunk .sp-table .sp-run-name{font-weight:600;color:#34445b;max-width:270px;white-space:normal;line-height:1.5}
.a1-splunk .sp-table .sp-run-id{color:#637187;font-variant-numeric:tabular-nums}
.a1-splunk .sp-table .sp-table-date{display:block;color:#7c8899;font-size:11px;margin-top:4px}
.a1-splunk .sp-table .sp-count{text-align:right;font-variant-numeric:tabular-nums}
.a1-splunk .sp-table .sp-button{padding:6px 10px;min-height:31px;font-size:12px}
.a1-splunk .sp-badge.sp-success{background:#edf7f0;color:#327051}
.a1-splunk .sp-badge.sp-failed{background:#fff0ef;color:#a34038}
.a1-splunk .sp-badge.sp-running{background:#fff7e7;color:#896223}
.a1-splunk .sp-row-selected>td{background:#f6f9ff}
.a1-splunk .sp-run-detail{padding:4px 5px;white-space:normal}
.a1-splunk .sp-run-detail .sp-panel-heading{margin:0 0 12px}
.a1-splunk .sp-run-detail pre{font:12px/1.85 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#465975;background:#f7f9fc;border:1px solid #e3eaf3;border-radius:6px;padding:17px;margin:12px 0 0;max-height:340px;overflow:auto}
.a1-splunk .sp-empty{text-align:center;padding:48px 24px;color:#637187;line-height:1.7;font-size:13px}
.a1-splunk .sp-empty svg{display:block;margin:0 auto 12px;color:#92a3ba}
.a1-splunk .sp-empty h2{margin-bottom:7px}
.a1-splunk .sp-history-footer{padding:14px 22px;border-top:1px solid #edf0f5;line-height:1.5;color:#748196;font-size:11px}
@media(max-width:760px){.a1-splunk .sp-fields{grid-template-columns:1fr}.a1-splunk .sp-form-section{padding:18px}.a1-splunk .sp-settings-footer{align-items:flex-start}.a1-splunk .sp-section-title{align-items:flex-start}.a1-splunk .sp-table th,.a1-splunk .sp-table td{padding:13px}}
@media(prefers-reduced-motion:reduce){.a1-splunk .sp-toggle,.a1-splunk .sp-toggle:before{transition:none}}
`;
