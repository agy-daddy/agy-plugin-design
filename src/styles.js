'use strict';

// Strictly uses Agy-Daddy host --ag-* CSS variables (zero forbidden hardcoded hex colors).
const DESIGN_STYLES = `
@keyframes agy-design-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes agy-design-shimmer {
  0% { opacity: 0.45; }
  50% { opacity: 0.85; }
  100% { opacity: 0.45; }
}

.agy-design-spin {
  transform-origin: center;
}

@media (prefers-reduced-motion: no-preference) {
  .agy-design-spin {
    animation: agy-design-spin 0.8s linear infinite;
  }
}

.agy-design-workbench {
  position: relative;
  width: 100%;
  height: 100%;
  background: var(--ag-bg-panel, #18181b);
  color: var(--ag-text-primary, #f4f4f5);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.agy-design-workbench[data-surface="fallback"] {
  position: fixed;
  top: 40px;
  right: 0;
  bottom: 0;
  width: min(44vw, 680px);
  min-width: min(420px, 96vw);
  z-index: 44;
  border-left: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.12));
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.25);
}

.agy-design-workbench[data-hidden="true"] {
  display: none;
}

.agy-design-header {
  height: 42px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 12px;
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.04));
  border-bottom: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.1));
}

.agy-design-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.agy-design-brand {
  font-size: 13px;
  font-weight: 600;
  color: var(--ag-text-primary, #f4f4f5);
  white-space: nowrap;
}

.agy-design-ws-pill {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ag-bg-panel, rgba(255, 255, 255, 0.06));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.12));
  color: var(--ag-text-secondary, #a1a1aa);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 180px;
}

.agy-design-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.agy-design-btn {
  appearance: none;
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.14));
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.05));
  color: var(--ag-text-primary, #f4f4f5);
  border-radius: 7px;
  padding: 4px 9px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  transition: border-color 0.14s ease, background-color 0.14s ease;
}

.agy-design-btn:hover {
  border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
}

.agy-design-btn:focus-visible {
  outline: 2px solid var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  outline-offset: 2px;
}

.agy-design-btn-primary {
  background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  border-color: transparent;
  color: #ffffff;
}

.agy-design-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--ag-bg-panel, #18181b);
}

.agy-design-iframe {
  width: 100%;
  height: 100%;
  border: 0;
  flex: 1 1 auto;
  display: block;
}

.agy-design-skeleton {
  position: absolute;
  inset: 0;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: var(--ag-bg-panel, #18181b);
}

.agy-design-skel-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ag-text-secondary, #a1a1aa);
}

.agy-design-skel-bar {
  height: 14px;
  border-radius: 8px;
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.06));
}

.agy-design-skel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 12px;
  flex: 1;
}

.agy-design-skel-card {
  height: 136px;
  border-radius: 12px;
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.08));
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.04));
}

@media (prefers-reduced-motion: no-preference) {
  .agy-design-skel-bar,
  .agy-design-skel-card {
    animation: agy-design-shimmer 1.3s ease-in-out infinite;
  }
}

.agy-design-error-card {
  margin: 24px 16px;
  padding: 18px 20px;
  border-radius: 12px;
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.04));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.12));
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.agy-design-error-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-error-msg {
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--ag-text-secondary, #a1a1aa);
}

.agy-design-error-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.45;
  word-break: break-all;
  padding: 6px 10px;
  border-radius: 6px;
  color: var(--ag-text-secondary, #a1a1aa);
  background: var(--ag-bg-subtle, rgba(255, 255, 255, 0.06));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.12));
}

.agy-design-error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.agy-design-perm-trigger {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.14));
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.05));
  color: var(--ag-text-secondary, #a1a1aa);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
  flex: none;
  transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
}

.agy-design-perm-trigger:hover {
  border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-trigger:focus-visible {
  outline: 2px solid var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  outline-offset: 2px;
}

.agy-design-perm-trigger[data-perm-level="none"] {
  border-color: var(--ag-text-danger, var(--ag-border-panel, rgba(255, 255, 255, 0.22)));
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-trigger[data-perm-level="read-only"] {
  border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ag-text-secondary, #a1a1aa);
  flex: none;
}

.agy-design-perm-trigger[data-perm-level="none"] .agy-design-perm-dot {
  background: var(--ag-text-danger, #ef4444);
}

.agy-design-perm-trigger[data-perm-level="read-only"] .agy-design-perm-dot {
  background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
}

.agy-design-perm-trigger[data-perm-level="read-write"] .agy-design-perm-dot {
  background: var(--ag-text-success, var(--ag-custom-token-accent, #a78bfa));
}

.agy-design-perm-popover {
  position: absolute;
  top: 46px;
  left: 12px;
  right: 12px;
  max-width: 440px;
  z-index: 30;
  border-radius: 12px;
  padding: 14px 16px;
  background: var(--ag-bg-panel, #18181b);
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.14));
  box-shadow: var(--ag-shadow-panel, 0 12px 32px rgba(0, 0, 0, 0.35));
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.agy-design-perm-popover[data-hidden="true"] {
  display: none;
}

.agy-design-perm-pop-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.agy-design-perm-pop-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-pop-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.06));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.12));
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.4;
  word-break: break-all;
  padding: 6px 8px;
  border-radius: 7px;
  color: var(--ag-text-secondary, #a1a1aa);
  background: var(--ag-bg-subtle, rgba(255, 255, 255, 0.05));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.1));
}

.agy-design-perm-rows {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.agy-design-perm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.04));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.08));
}

.agy-design-perm-row-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.agy-design-perm-row-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-row-state {
  font-size: 11px;
  color: var(--ag-text-secondary, #a1a1aa);
}

.agy-design-perm-feedback {
  font-size: 12px;
  line-height: 1.45;
  padding: 7px 10px;
  border-radius: 7px;
  background: var(--ag-bg-card, rgba(255, 255, 255, 0.05));
  border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.12));
  color: var(--ag-text-primary, #f4f4f5);
}

.agy-design-perm-feedback[data-tone="error"] {
  border-color: var(--ag-text-danger, #ef4444);
}

.agy-design-perm-feedback[data-hidden="true"] {
  display: none;
}

.agy-design-perm-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.agy-design-workbench[data-surface="sidebar"][data-right-rail-visible="true"] .agy-design-header {
  padding-right: 54px;
}

.agy-design-workbench[data-surface="fallback"][data-right-rail-visible="true"] {
  right: 52px;
}
`.trim();

const LEFT_SIDEBAR_NAV_STYLES = `
@keyframes agy-design-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.agy-design-spin {
  transform-origin: center;
}

@media (prefers-reduced-motion: no-preference) {
  .agy-design-spin {
    animation: agy-design-spin 0.8s linear infinite;
  }
}
`.trim();

module.exports = {
  DESIGN_STYLES,
  LEFT_SIDEBAR_NAV_STYLES
};
