'use client';

import type {
  BrandProductLineDto,
  GeoMarket,
  VisibilityEngineAvailabilityItem,
  VisibilityEngineKey,
  VisibilityScheduleCadence,
  VisibilityScheduleRecord,
  VisibilityScheduleReportPushStatus,
  VisibilityScheduleStatus,
} from '@geomix/shared';
import {
  VISIBILITY_SCHEDULE_CADENCES,
  VISIBILITY_SCHEDULE_CADENCE_LABELS,
  VISIBILITY_SCHEDULE_CONSECUTIVE_SKIP_ALERT_THRESHOLD,
  VISIBILITY_SCHEDULE_DEFAULTS,
  VISIBILITY_SCHEDULE_REPORT_PUSH_STATUS_LABELS,
  VISIBILITY_SCHEDULE_STATUS_LABELS,
  VISIBILITY_SCHEDULE_TIMEZONES,
  VISIBILITY_SCHEDULE_WEEKDAYS,
  formatShanghaiDateTime,
  isAllowedFeishuWebhookUrl,
  readProductLineMarketSeedPrompts,
} from '@geomix/shared';
import { Button, Checkbox, Drawer, Input, Radio, Select, Switch } from 'antd';
import type { JSX } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
  isSafeHttpUrl,
  testVisibilityScheduleWebhook,
  updateVisibilitySchedule,
} from '../../lib/visibility';
import { useUxFeedback } from '../crud/ux-feedback';
import { StatusBadge } from '../ui';
import { extractErrorMessage } from './visibility-workspace-helpers';

export type VisibilityScheduleDrawerProps = {
  open: boolean;
  brandId: string;
  market: GeoMarket;
  schedule: VisibilityScheduleRecord | null;
  loading: boolean;
  productLines: readonly BrandProductLineDto[];
  engines: readonly VisibilityEngineAvailabilityItem[];
  readOnly: boolean;
  onClose: () => void;
  onSaved: (saved: VisibilityScheduleRecord) => void;
};

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: h,
  label: `${String(h).padStart(2, '0')} 时`,
}));

const BASE_MINUTE_VALUES = [0, 15, 30, 45];

export function VisibilityScheduleDrawer({
  open,
  brandId,
  market,
  schedule,
  loading,
  productLines,
  engines,
  readOnly,
  onClose,
  onSaved,
}: VisibilityScheduleDrawerProps): JSX.Element {
  const feedback = useUxFeedback();

  const [enabled, setEnabled] = useState<boolean>(VISIBILITY_SCHEDULE_DEFAULTS.enabled);
  const [cadence, setCadence] = useState<VisibilityScheduleCadence>(
    VISIBILITY_SCHEDULE_DEFAULTS.cadence,
  );
  const [dayOfWeek, setDayOfWeek] = useState<number>(VISIBILITY_SCHEDULE_DEFAULTS.dayOfWeek);
  const [hour, setHour] = useState<number>(VISIBILITY_SCHEDULE_DEFAULTS.hour);
  const [minute, setMinute] = useState<number>(VISIBILITY_SCHEDULE_DEFAULTS.minute);
  const [timezone, setTimezone] = useState<string>(VISIBILITY_SCHEDULE_DEFAULTS.timezone);
  const [productLineScope, setProductLineScope] = useState<'all' | 'custom'>('all');
  const [selectedProductLineIds, setSelectedProductLineIds] = useState<string[]>([]);
  const [engineStrategy, setEngineStrategy] = useState<'all_online' | 'custom'>('all_online');
  const [selectedEngines, setSelectedEngines] = useState<VisibilityEngineKey[]>([]);

  // Auto-report & Feishu Webhook fields (#518)
  const [autoReportEnabled, setAutoReportEnabled] = useState<boolean>(false);
  const [reportTitlePrefix, setReportTitlePrefix] = useState<string>('');
  const [feishuWebhookInput, setFeishuWebhookInput] = useState<string>('');
  const [feishuSecretInput, setFeishuSecretInput] = useState<string>('');
  const [clearFeishuWebhook, setClearFeishuWebhook] = useState<boolean>(false);
  const [clearFeishuSecret, setClearFeishuSecret] = useState<boolean>(false);
  const [testingWebhook, setTestingWebhook] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const src = schedule;
    setEnabled(src?.enabled ?? VISIBILITY_SCHEDULE_DEFAULTS.enabled);
    setCadence(src?.cadence ?? VISIBILITY_SCHEDULE_DEFAULTS.cadence);
    setDayOfWeek(src?.dayOfWeek ?? VISIBILITY_SCHEDULE_DEFAULTS.dayOfWeek);
    setHour(src?.hour ?? VISIBILITY_SCHEDULE_DEFAULTS.hour);
    setMinute(src?.minute ?? VISIBILITY_SCHEDULE_DEFAULTS.minute);
    setTimezone(src?.timezone ?? VISIBILITY_SCHEDULE_DEFAULTS.timezone);

    const lineIds = src?.productLineIds ?? [];
    setProductLineScope(lineIds.length > 0 ? 'custom' : 'all');
    setSelectedProductLineIds(lineIds);

    const engs = src?.engines ?? [];
    setEngineStrategy(engs.length > 0 ? 'custom' : 'all_online');
    setSelectedEngines(engs);

    setAutoReportEnabled(Boolean(src?.autoReportEnabled));
    setReportTitlePrefix(src?.reportTitlePrefix ?? '');
    setFeishuWebhookInput('');
    setFeishuSecretInput('');
    setClearFeishuWebhook(false);
    setClearFeishuSecret(false);
    setTestResult(null);
  }, [open, schedule]);

  const minuteOptions = useMemo(() => {
    const values = BASE_MINUTE_VALUES.includes(minute)
      ? BASE_MINUTE_VALUES
      : [...BASE_MINUTE_VALUES, minute].sort((a, b) => a - b);
    return values.map((m) => ({
      value: m,
      label: `${String(m).padStart(2, '0')} 分`,
    }));
  }, [minute]);

  const timezoneOptions = useMemo(() => {
    const list = VISIBILITY_SCHEDULE_TIMEZONES.map((item) => ({
      value: item.value as string,
      label: item.label as string,
    }));
    if (timezone && !list.some((item) => item.value === timezone)) {
      list.unshift({ value: timezone, label: timezone });
    }
    return list;
  }, [timezone]);

  const productLineOptions = useMemo(
    () =>
      productLines.map((line) => {
        const promptCount = readProductLineMarketSeedPrompts(line.seedPromptsJson, market).length;
        return {
          value: line.id,
          label: `${line.name}（${promptCount} 问句）`,
        };
      }),
    [market, productLines],
  );

  const engineOptions = useMemo(
    () =>
      engines.map((eng) => ({
        value: eng.key,
        label: eng.available ? eng.label : `${eng.label}（离线）`,
      })),
    [engines],
  );

  const lastStatusLabel = useMemo(() => {
    const raw = schedule?.lastStatus;
    if (!raw) return '尚无执行记录';
    return VISIBILITY_SCHEDULE_STATUS_LABELS[raw as VisibilityScheduleStatus] ?? raw;
  }, [schedule?.lastStatus]);

  const lastReportPushLabel = useMemo(() => {
    const raw = schedule?.lastReportPushStatus;
    if (!raw) return '尚无推送记录';
    return (
      VISIBILITY_SCHEDULE_REPORT_PUSH_STATUS_LABELS[raw as VisibilityScheduleReportPushStatus] ??
      raw
    );
  }, [schedule?.lastReportPushStatus]);

  const showConsecutiveSkipAlert =
    (schedule?.consecutiveSkips ?? 0) >= VISIBILITY_SCHEDULE_CONSECUTIVE_SKIP_ALERT_THRESHOLD;

  const hasEffectiveWebhook = Boolean(
    feishuWebhookInput.trim() || (schedule?.feishuWebhookConfigured && !clearFeishuWebhook),
  );

  const handleTestWebhook = async () => {
    if (readOnly) return;
    const trimmedUrl = feishuWebhookInput.trim();
    if (trimmedUrl && !isAllowedFeishuWebhookUrl(trimmedUrl)) {
      const msg =
        '飞书 Webhook URL 仅支持 https://open.feishu.cn/open-apis/bot/v2/hook/... 或 open.larksuite.com';
      setTestResult({ ok: false, message: msg });
      feedback.notifyError(msg);
      return;
    }
    if (!hasEffectiveWebhook) {
      const msg = '请先输入或保存飞书 Webhook URL';
      setTestResult({ ok: false, message: msg });
      feedback.notifyError(msg);
      return;
    }

    setTestingWebhook(true);
    setTestResult(null);
    try {
      const res = await testVisibilityScheduleWebhook(brandId, market, {
        ...(trimmedUrl ? { feishuWebhookUrl: trimmedUrl } : {}),
        ...(feishuSecretInput.trim() ? { feishuSecret: feishuSecretInput.trim() } : {}),
        ...(reportTitlePrefix.trim() ? { reportTitlePrefix: reportTitlePrefix.trim() } : {}),
      });
      setTestResult({ ok: res.ok, message: res.message });
      if (res.ok) {
        feedback.notifySuccess('飞书测试推送已发送');
      } else {
        feedback.notifyError(res.message);
      }
    } catch (error) {
      const msg = extractErrorMessage(error, '测试推送失败');
      setTestResult({ ok: false, message: msg });
      feedback.notifyError(msg);
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleSave = async () => {
    if (readOnly) return;
    if (productLineScope === 'custom' && selectedProductLineIds.length === 0) {
      feedback.notifyError('请至少勾选一条产品线，或切换为全部产品线');
      return;
    }
    if (engineStrategy === 'custom' && selectedEngines.length === 0) {
      feedback.notifyError('请至少选择一个引擎，或切换为全部在线引擎');
      return;
    }
    const trimmedWebhook = feishuWebhookInput.trim();
    if (trimmedWebhook && !isAllowedFeishuWebhookUrl(trimmedWebhook)) {
      feedback.notifyError(
        '飞书 Webhook URL 仅支持 https://open.feishu.cn/open-apis/bot/v2/hook/... 或 open.larksuite.com',
      );
      return;
    }
    if (autoReportEnabled && !hasEffectiveWebhook) {
      feedback.notifyError('开启自动推送飞书周报前，请先配置有效的飞书 Webhook URL');
      return;
    }

    setSaving(true);
    try {
      const saved = await updateVisibilitySchedule(brandId, market, {
        enabled,
        cadence,
        dayOfWeek,
        hour,
        minute,
        timezone,
        productLineIds: productLineScope === 'custom' ? selectedProductLineIds : [],
        engines: engineStrategy === 'custom' ? selectedEngines : [],
        autoReportEnabled,
        reportTitlePrefix: reportTitlePrefix.trim() || null,
        ...(trimmedWebhook ? { feishuWebhookUrl: trimmedWebhook } : {}),
        ...(feishuSecretInput.trim() ? { feishuSecret: feishuSecretInput.trim() } : {}),
        ...(clearFeishuWebhook ? { clearFeishuWebhook: true } : {}),
        ...(clearFeishuSecret ? { clearFeishuSecret: true } : {}),
      });
      onSaved(saved);
      feedback.notifySuccess(saved.enabled ? '定时观测已开启' : '定时观测已保存');
      onClose();
    } catch (error) {
      feedback.notifyError(extractErrorMessage(error, '保存定时观测失败'));
    } finally {
      setSaving(false);
    }
  };

  const safeReportShareUrl =
    schedule?.lastReportShareUrl && isSafeHttpUrl(schedule.lastReportShareUrl)
      ? schedule.lastReportShareUrl
      : null;

  return (
    <Drawer
      title="定时观测"
      open={open}
      onClose={onClose}
      width={460}
      destroyOnClose={false}
      footer={
        <div className="gm-vis-schedule-footer">
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            type="primary"
            data-testid="visibility-schedule-save-btn"
            loading={saving}
            disabled={readOnly || loading}
            onClick={() => void handleSave()}
          >
            保存
          </Button>
        </div>
      }
    >
      <div className="gm-vis-schedule-drawer-body" data-testid="visibility-schedule-drawer">
        {/* 1. 总开关 */}
        <div className="gm-vis-schedule-section gm-vis-schedule-row">
          <div>
            <div className="gm-vis-schedule-label">定时观测</div>
            <div className="gm-vis-schedule-hint">
              按当前市场（{market === 'GLOBAL' ? '海外' : '国内'}）独立开关
            </div>
          </div>
          <Switch
            checked={enabled}
            disabled={readOnly || loading}
            onChange={setEnabled}
            checkedChildren="开启"
            unCheckedChildren="暂停"
            data-testid="visibility-schedule-enabled-switch"
          />
        </div>

        {/* 2. 频率与时间 */}
        <div className="gm-vis-schedule-section">
          <div className="gm-vis-schedule-label">频率与时间</div>
          <div className="gm-vis-schedule-grid">
            <Select
              value={cadence}
              disabled={readOnly || loading}
              onChange={(val) => setCadence(val)}
              options={VISIBILITY_SCHEDULE_CADENCES.map((c) => ({
                value: c,
                label: VISIBILITY_SCHEDULE_CADENCE_LABELS[c],
              }))}
              aria-label="观测频率"
              data-testid="visibility-schedule-cadence"
            />
            <Select
              value={dayOfWeek}
              disabled={readOnly || loading}
              onChange={(val) => setDayOfWeek(val)}
              options={VISIBILITY_SCHEDULE_WEEKDAYS.map((w) => ({
                value: w.value,
                label: w.label,
              }))}
              aria-label="星期"
              data-testid="visibility-schedule-weekday"
            />
            <Select
              value={hour}
              disabled={readOnly || loading}
              onChange={(val) => setHour(val)}
              options={HOUR_OPTIONS}
              aria-label="小时"
              data-testid="visibility-schedule-hour"
            />
            <Select
              value={minute}
              disabled={readOnly || loading}
              onChange={(val) => setMinute(val)}
              options={minuteOptions}
              aria-label="分钟"
              data-testid="visibility-schedule-minute"
            />
          </div>
          <Select
            className="gm-vis-schedule-tz"
            value={timezone}
            disabled={readOnly || loading}
            onChange={(val) => setTimezone(val)}
            options={timezoneOptions}
            aria-label="时区"
            data-testid="visibility-schedule-timezone"
          />
        </div>

        {/* 3. 产品线范围 */}
        <div className="gm-vis-schedule-section">
          <div className="gm-vis-schedule-label">产品线范围</div>
          {productLines.length > 0 ? (
            <>
              <Radio.Group
                value={productLineScope}
                disabled={readOnly || loading}
                onChange={(e) => setProductLineScope(e.target.value as 'all' | 'custom')}
              >
                <Radio value="all">全部产品线</Radio>
                <Radio value="custom">指定产品线</Radio>
              </Radio.Group>
              {productLineScope === 'custom' ? (
                <Checkbox.Group
                  className="gm-vis-schedule-checklist"
                  value={selectedProductLineIds}
                  disabled={readOnly || loading}
                  onChange={(vals) => setSelectedProductLineIds(vals as string[])}
                  options={productLineOptions}
                />
              ) : null}
            </>
          ) : (
            <div className="gm-vis-schedule-hint">将按当前品牌市场最新监控问句执行</div>
          )}
        </div>

        {/* 4. 引擎策略 */}
        <div className="gm-vis-schedule-section">
          <div className="gm-vis-schedule-label">引擎策略</div>
          <Radio.Group
            value={engineStrategy}
            disabled={readOnly || loading}
            onChange={(e) => setEngineStrategy(e.target.value as 'all_online' | 'custom')}
          >
            <Radio value="all_online">全部在线引擎（推荐）</Radio>
            <Radio value="custom">指定引擎</Radio>
          </Radio.Group>
          {engineStrategy === 'custom' ? (
            <Checkbox.Group
              className="gm-vis-schedule-checklist"
              value={selectedEngines}
              disabled={readOnly || loading}
              onChange={(vals) => setSelectedEngines(vals as VisibilityEngineKey[])}
              options={engineOptions}
            />
          ) : null}
        </div>

        {/* 5. 观测后自动推送飞书周报 (#518) */}
        <div className="gm-vis-schedule-section gm-vis-schedule-status-box">
          <div className="gm-vis-schedule-section gm-vis-schedule-row">
            <div>
              <div className="gm-vis-schedule-label">自动推送飞书周报</div>
              <div className="gm-vis-schedule-hint">本轮观测完结后自动生成近 7 天周报并推送群</div>
            </div>
            <Switch
              checked={autoReportEnabled}
              disabled={readOnly || loading}
              onChange={setAutoReportEnabled}
              checkedChildren="开启"
              unCheckedChildren="关闭"
              data-testid="visibility-schedule-auto-report-switch"
            />
          </div>

          <div className="gm-vis-schedule-field">
            <div className="gm-vis-schedule-hint">推送标题前缀（选填）</div>
            <Input
              value={reportTitlePrefix}
              disabled={readOnly || loading}
              maxLength={80}
              onChange={(e) => setReportTitlePrefix(e.target.value)}
              placeholder={`默认：品牌名 ${market === 'GLOBAL' ? '海外' : '国内'} GEO 观测`}
              data-testid="visibility-schedule-report-prefix"
            />
          </div>

          <div className="gm-vis-schedule-field">
            <div className="gm-vis-schedule-field-head">
              <span className="gm-vis-schedule-hint">飞书机器人 Webhook URL</span>
              {schedule?.feishuWebhookConfigured && !clearFeishuWebhook ? (
                <Button
                  size="small"
                  type="text"
                  disabled={readOnly || loading}
                  onClick={() => {
                    setClearFeishuWebhook(true);
                    setFeishuWebhookInput('');
                  }}
                >
                  清空
                </Button>
              ) : null}
            </div>
            <Input
              value={feishuWebhookInput}
              disabled={readOnly || loading}
              onChange={(e) => {
                setFeishuWebhookInput(e.target.value);
                if (clearFeishuWebhook) setClearFeishuWebhook(false);
              }}
              placeholder={
                schedule?.feishuWebhookConfigured && !clearFeishuWebhook
                  ? `${schedule.feishuWebhookMasked ?? '已配置'}（留空保留）`
                  : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
              }
              data-testid="visibility-schedule-feishu-webhook"
            />
          </div>

          <div className="gm-vis-schedule-field">
            <div className="gm-vis-schedule-field-head">
              <span className="gm-vis-schedule-hint">签名校验密钥 Secret（选填）</span>
              {schedule?.feishuSecretConfigured && !clearFeishuSecret ? (
                <Button
                  size="small"
                  type="text"
                  disabled={readOnly || loading}
                  onClick={() => {
                    setClearFeishuSecret(true);
                    setFeishuSecretInput('');
                  }}
                >
                  清空
                </Button>
              ) : null}
            </div>
            <Input.Password
              value={feishuSecretInput}
              disabled={readOnly || loading}
              onChange={(e) => {
                setFeishuSecretInput(e.target.value);
                if (clearFeishuSecret) setClearFeishuSecret(false);
              }}
              placeholder={
                schedule?.feishuSecretConfigured && !clearFeishuSecret
                  ? '已配置（留空保留原密钥）'
                  : '输入飞书机器人签名密钥'
              }
              data-testid="visibility-schedule-feishu-secret"
            />
          </div>

          <div className="gm-vis-schedule-test-row">
            <Button
              size="small"
              loading={testingWebhook}
              disabled={readOnly || loading || !hasEffectiveWebhook}
              onClick={() => void handleTestWebhook()}
              data-testid="visibility-schedule-test-webhook-btn"
            >
              测试推送
            </Button>
            {testResult ? (
              <span
                className={
                  testResult.ok
                    ? 'gm-vis-schedule-test-msg gm-vis-schedule-test-msg--ok'
                    : 'gm-vis-schedule-test-msg gm-vis-schedule-test-msg--err'
                }
                data-testid="visibility-schedule-test-result"
              >
                {testResult.message}
              </span>
            ) : null}
          </div>
        </div>

        {/* 6. 运行状态区 */}
        <div className="gm-vis-schedule-section gm-vis-schedule-status-box">
          <div className="gm-vis-schedule-label">运行状态</div>
          <div className="gm-vis-schedule-status-row">
            <span className="gm-vis-schedule-status-key">下次执行</span>
            <span className="gm-num" data-testid="visibility-schedule-next-run">
              {schedule?.enabled && schedule.nextRunAt
                ? formatShanghaiDateTime(schedule.nextRunAt)
                : '未开启'}
            </span>
          </div>
          <div className="gm-vis-schedule-status-row">
            <span className="gm-vis-schedule-status-key">上次观测</span>
            <span data-testid="visibility-schedule-last-status">
              {lastStatusLabel}
              {schedule?.lastTriggeredAt
                ? ` · ${formatShanghaiDateTime(schedule.lastTriggeredAt)}`
                : ''}
            </span>
          </div>
          {schedule?.lastSkipReason ? (
            <div
              className="gm-vis-schedule-skip-reason"
              data-testid="visibility-schedule-skip-reason"
            >
              {schedule.lastSkipReason}
            </div>
          ) : null}
          <div className="gm-vis-schedule-status-row">
            <span className="gm-vis-schedule-status-key">飞书周报</span>
            <span data-testid="visibility-schedule-report-status">
              {lastReportPushLabel}
              {schedule?.lastReportPushedAt
                ? ` · ${formatShanghaiDateTime(schedule.lastReportPushedAt)}`
                : ''}
            </span>
          </div>
          {schedule?.lastReportPushError ? (
            <div
              className="gm-vis-schedule-skip-reason"
              data-testid="visibility-schedule-report-error"
            >
              {schedule.lastReportPushError}
            </div>
          ) : null}
          {safeReportShareUrl ? (
            <div className="gm-vis-schedule-status-row">
              <span className="gm-vis-schedule-status-key">最近周报</span>
              <a
                href={safeReportShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="visibility-schedule-report-link"
              >
                查看周报
              </a>
            </div>
          ) : null}
          {showConsecutiveSkipAlert ? (
            <div className="gm-vis-schedule-warn" data-testid="visibility-schedule-skip-alert">
              <StatusBadge tone="warning" label="连续跳过" />
              <span>已连续跳过 {schedule?.consecutiveSkips} 次，请检查点数余额或引擎状态</span>
            </div>
          ) : null}
        </div>
      </div>
    </Drawer>
  );
}
