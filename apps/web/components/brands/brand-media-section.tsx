/* eslint-disable @next/next/no-img-element */
'use client';

import {
  BRAND_MEDIA_DESCRIPTION_MAX_CHARS,
  BRAND_MEDIA_MAX_TAGS,
  BRAND_MEDIA_UPLOAD_MAX_FILES,
  MEDIA_SHOT_TYPES,
  formatGalleryBytes,
  formatShanghaiDateTime,
  normalizeMediaTags,
  parseMediaTagInput,
  validateClientUploadFile,
  type BrandMediaAssetRecord,
  type BrandProductLineDto,
  type BrandRecord,
  type MediaShotType,
  type MediaStorageSummary,
  type UpdateBrandMediaInput,
} from '@geomix/shared';
import { Alert, Button, Input, Modal } from 'antd';
import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  autoTagBrandMedia,
  autoTagBrandMediaBatch,
  deleteBrandMedia,
  listBrandMedia,
  resolveMediaUrl,
  updateBrandMediaAlt,
  uploadBrandMedia,
} from '../../lib/brands';
import { MEDIA_SHOT_TYPE_SHORT, MEDIA_TAG_STATUS_SHORT } from '../../lib/short-labels';
import { useTaskPolling } from '../../lib/use-task-polling';
import { useUxFeedback } from '../crud/ux-feedback';
import { SignalError, SignalSkeleton } from '../geo/primitives';
import { EmptyState, Explain, Section, StatusBadge } from '../ui';
import { defaultAltFromFilename } from './brand-form-helpers';

export type BrandMediaSectionProps = {
  brand: BrandRecord;
  productLines?: readonly BrandProductLineDto[];
  items: readonly BrandMediaAssetRecord[];
  storage: MediaStorageSummary | null;
  loading: boolean;
  error: string | null;
  readOnly: boolean;
  onRetry: () => void;
  onMediaChanged: (
    nextItems: BrandMediaAssetRecord[],
    nextStorage: MediaStorageSummary | null,
  ) => void;
};

type ShotFilterValue = 'ALL' | MediaShotType;

function areTagArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, idx) => item === b[idx]);
}

export function BrandMediaSection({
  brand,
  productLines = [],
  items,
  storage,
  loading,
  error,
  readOnly,
  onRetry,
  onMediaChanged,
}: BrandMediaSectionProps) {
  const feedback = useUxFeedback();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadProductLineId, setUploadProductLineId] = useState<string>('');

  const [shotFilter, setShotFilter] = useState<ShotFilterValue>('ALL');
  const [searchText, setSearchText] = useState('');
  const [batchTagging, setBatchTagging] = useState(false);
  const [retaggingId, setRetaggingId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingShotType, setEditingShotType] = useState<MediaShotType | ''>('');
  const [editingTagsText, setEditingTagsText] = useState('');
  const [editingDescription, setEditingDescription] = useState('');
  const [editingProductLineId, setEditingProductLineId] = useState<string>('');
  const [savingAlt, setSavingAlt] = useState(false);

  const [previewAsset, setPreviewAsset] = useState<BrandMediaAssetRecord | null>(null);

  const productLineNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const line of productLines) {
      map.set(line.id, line.name);
    }
    return map;
  }, [productLines]);

  const untaggedCount = useMemo(
    () =>
      items.filter((asset) => {
        const status = asset.tagStatus ?? 'NONE';
        return status === 'NONE' || status === 'FAILED';
      }).length,
    [items],
  );

  const hasTaggingInFlight = useMemo(
    () => items.some((asset) => asset.tagStatus === 'TAGGING'),
    [items],
  );

  const pollTaggingStatus = useCallback(async () => {
    const res = await listBrandMedia(brand.id, { storage: window.sessionStorage });
    onMediaChanged(res.items, res.storage);
  }, [brand.id, onMediaChanged]);

  useTaskPolling({
    enabled: hasTaggingInFlight && !uploading,
    intervalMs: 3000,
    onPoll: pollTaggingStatus,
  });

  const visibleItems = useMemo(() => {
    const cleanQuery = searchText.trim().toLowerCase();
    return items.filter((asset) => {
      if (shotFilter !== 'ALL' && asset.shotType !== shotFilter) {
        return false;
      }
      if (!cleanQuery) return true;
      const tags = normalizeMediaTags(asset.tags);
      const lineName = asset.productLineId
        ? (productLineNameMap.get(asset.productLineId) ?? '')
        : '';
      const haystack = [asset.title, asset.description ?? '', lineName, ...tags]
        .join(' ')
        .toLowerCase();
      return haystack.includes(cleanQuery);
    });
  }, [items, productLineNameMap, searchText, shotFilter]);

  const startEditing = (asset: BrandMediaAssetRecord) => {
    setEditingId(asset.id);
    setEditingTitle(asset.title);
    setEditingShotType(asset.shotType ?? '');
    setEditingTagsText(normalizeMediaTags(asset.tags).join('，'));
    setEditingDescription(asset.description ?? '');
    setEditingProductLineId(asset.productLineId ?? '');
  };

  const handleFilesSelected = async (rawFiles: FileList | File[] | null) => {
    if (!rawFiles || rawFiles.length === 0 || readOnly || uploading) return;
    setUploadNotice(null);

    const fileList = Array.from(rawFiles);
    if (fileList.length > BRAND_MEDIA_UPLOAD_MAX_FILES) {
      setUploadNotice(`单次最多上传 ${BRAND_MEDIA_UPLOAD_MAX_FILES} 张图片，已截断超出部分`);
    }
    const candidates = fileList.slice(0, BRAND_MEDIA_UPLOAD_MAX_FILES);

    const validFiles: File[] = [];
    const rejected: string[] = [];

    for (const file of candidates) {
      const checked = validateClientUploadFile({
        name: file.name,
        size: file.size,
        type: file.type,
      });
      if (!checked.ok) {
        rejected.push(`${file.name}（${checked.message}）`);
      } else {
        validFiles.push(file);
      }
    }

    if (rejected.length > 0) {
      setUploadNotice(`以下文件未通过校验：${rejected.join('；')}`);
    }
    if (validFiles.length === 0) return;

    setUploading(true);
    let currentItems = [...items];
    let currentStorage = storage;
    let uploadedCount = 0;

    try {
      for (const file of validFiles) {
        try {
          const res = await uploadBrandMedia(
            brand.id,
            {
              file,
              title: defaultAltFromFilename(file.name),
              ...(uploadProductLineId ? { productLineId: uploadProductLineId } : {}),
            },
            { storage: window.sessionStorage },
          );
          const added = res.items.length > 0 ? res.items : [res.item];
          currentItems = [...added, ...currentItems];
          currentStorage = res.storage ?? currentStorage;
          uploadedCount += added.length;
          onMediaChanged(currentItems, currentStorage);
          for (const warn of res.warnings ?? []) {
            feedback.notifyWarning(warn);
          }
        } catch (reason: unknown) {
          const msg = reason instanceof Error && reason.message ? reason.message : '上传失败';
          rejected.push(`${file.name}（${msg}）`);
        }
      }

      if (uploadedCount > 0) {
        feedback.notifySuccess(`已上传 ${uploadedCount} 张实拍图并完成自动打标`);
      }
      if (rejected.length > 0) {
        setUploadNotice(`部分图片未上传成功：${rejected.join('；')}`);
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (readOnly || uploading) return;
    void handleFilesSelected(event.dataTransfer.files);
  };

  const handleSaveAlt = async (asset: BrandMediaAssetRecord) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      feedback.notifyWarning('请填写图片说明');
      return;
    }

    const nextShotType: MediaShotType | null = editingShotType || null;
    const prevShotType: MediaShotType | null = asset.shotType ?? null;
    const nextTags = parseMediaTagInput(editingTagsText);
    const prevTags = normalizeMediaTags(asset.tags);
    const nextDesc = editingDescription.trim() || null;
    const prevDesc = asset.description?.trim() || null;
    const nextLineId = editingProductLineId.trim() || null;
    const prevLineId = asset.productLineId ?? null;

    const payload: UpdateBrandMediaInput = {};
    if (
      trimmed !== asset.title ||
      (nextShotType === prevShotType &&
        areTagArraysEqual(nextTags, prevTags) &&
        nextDesc === prevDesc &&
        nextLineId === prevLineId)
    ) {
      payload.title = trimmed;
    }
    if (nextShotType !== prevShotType) {
      payload.shotType = nextShotType;
    }
    if (!areTagArraysEqual(nextTags, prevTags)) {
      payload.tags = nextTags;
    }
    if (nextDesc !== prevDesc) {
      payload.description = nextDesc;
    }
    if (nextLineId !== prevLineId) {
      payload.productLineId = nextLineId;
    }

    setSavingAlt(true);
    try {
      const updated = await updateBrandMediaAlt(brand.id, asset.id, payload, {
        storage: window.sessionStorage,
      });
      const nextItems = items.map((item) => (item.id === asset.id ? updated : item));
      onMediaChanged(nextItems, storage);
      setEditingId(null);
      feedback.notifySuccess('已更新图片信息');
    } catch (reason: unknown) {
      feedback.notifyError(
        reason instanceof Error && reason.message ? reason.message : '更新图片信息失败',
      );
    } finally {
      setSavingAlt(false);
    }
  };

  const handleAutoTagSingle = async (asset: BrandMediaAssetRecord) => {
    if (readOnly || retaggingId) return;
    setRetaggingId(asset.id);
    try {
      const updated = await autoTagBrandMedia(brand.id, asset.id, {
        storage: window.sessionStorage,
      });
      const nextItems = items.map((item) => (item.id === asset.id ? updated : item));
      onMediaChanged(nextItems, storage);
      if (editingId === asset.id) {
        setEditingTitle(updated.title);
        setEditingShotType(updated.shotType ?? '');
        setEditingTagsText(normalizeMediaTags(updated.tags).join('，'));
        setEditingDescription(updated.description ?? '');
        setEditingProductLineId(updated.productLineId ?? '');
      }
      if (previewAsset?.id === asset.id) {
        setPreviewAsset(updated);
      }
      feedback.notifySuccess('已完成智能打标');
    } catch (reason: unknown) {
      feedback.notifyError(
        reason instanceof Error && reason.message ? reason.message : '自动打标失败',
      );
    } finally {
      setRetaggingId(null);
    }
  };

  const handleAutoTagBatch = async () => {
    if (readOnly || batchTagging || untaggedCount === 0) return;
    setBatchTagging(true);
    try {
      const res = await autoTagBrandMediaBatch(
        brand.id,
        { onlyUntagged: true },
        { storage: window.sessionStorage },
      );
      const refreshed = await listBrandMedia(brand.id, { storage: window.sessionStorage });
      onMediaChanged(refreshed.items, refreshed.storage);
      if (res.queued > 0) {
        feedback.notifySuccess(`已加入后台打标 ${res.queued} 张`);
      } else if (res.tagged > 0) {
        feedback.notifySuccess(`已完成打标 ${res.tagged} 张`);
      } else {
        feedback.notifyWarning('暂无待补标图片');
      }
    } catch (reason: unknown) {
      feedback.notifyError(
        reason instanceof Error && reason.message ? reason.message : '批量补标失败',
      );
    } finally {
      setBatchTagging(false);
    }
  };

  const handleDeleteAsset = (asset: BrandMediaAssetRecord) => {
    feedback.confirm({
      title: `确认删除图片「${asset.title}」？`,
      content: '删除后将同步释放存储空间，且无法恢复。',
      okText: '确认删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const res = await deleteBrandMedia(brand.id, asset.id, {
            storage: window.sessionStorage,
          });
          const nextItems = items.filter((item) => item.id !== asset.id);
          onMediaChanged(nextItems, res.storage ?? storage);
          if (previewAsset?.id === asset.id) {
            setPreviewAsset(null);
          }
          feedback.notifySuccess('已删除产品图片');
        } catch (reason: unknown) {
          feedback.notifyError(
            reason instanceof Error && reason.message ? reason.message : '删除产品图片失败',
          );
        }
      },
    });
  };

  return (
    <Section
      id="brand-section-media"
      variant="plain"
      aria-label="真实产品实拍图库"
      title={
        <span className="gm-brand-section-title-row">
          <span>实拍图</span>
          {storage ? (
            <StatusBadge tone="neutral" label={`${storage.usedText} / ${storage.limitText}`} />
          ) : null}
        </span>
      }
      description="上传产品实拍图自动识别类型、场景与标签并建语义索引，写作时按主题自动推荐与精准引用（0 点）。"
    >
      {/* Flat Drag-and-Drop Upload Zone */}
      <div
        data-testid="brand-media-dropzone"
        className={[
          'gm-brand-dropzone',
          dragOver ? 'is-dragover' : '',
          readOnly ? 'is-disabled' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onDragOver={(event) => {
          event.preventDefault();
          if (!readOnly && !uploading) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          aria-label="上传产品实拍图"
          disabled={readOnly || uploading}
          className="gm-brand-hidden-file-input"
          onChange={(event) => void handleFilesSelected(event.target.files)}
        />
        <div className="gm-brand-dropzone-copy">
          <div className="gm-brand-alert-title-row">
            <strong>拖入图片</strong>
            <Explain
              text={`支持 JPG / PNG / WebP，单张 ≤ 100MB，单次最多 ${BRAND_MEDIA_UPLOAD_MAX_FILES} 张；自动压缩去隐私信息并智能打标。`}
            />
          </div>
        </div>
        <div className="gm-brand-dropzone-actions">
          {productLines.length > 0 ? (
            <select
              aria-label="上传归属产品线"
              data-testid="brand-media-upload-line-select"
              value={uploadProductLineId}
              disabled={readOnly || uploading}
              onChange={(event) => setUploadProductLineId(event.target.value)}
              className="gm-brand-media-select"
            >
              <option value="">品牌通用</option>
              {productLines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.name}
                </option>
              ))}
            </select>
          ) : null}
          <Button
            type="default"
            autoInsertSpace={false}
            data-testid="brand-media-upload-btn"
            disabled={readOnly}
            loading={uploading}
            className="gm-brand-btn-nowrap"
            onClick={() => fileInputRef.current?.click()}
          >
            上传
          </Button>
        </div>
      </div>

      {uploadNotice ? (
        <Alert type="warning" showIcon message={uploadNotice} className="gm-brand-mt-sm" />
      ) : null}

      {/* Compact Tag Filter & Batch Re-Tag Toolbar */}
      {items.length > 0 ? (
        <div className="gm-brand-media-toolbar" data-testid="brand-media-toolbar">
          <div className="gm-brand-media-shot-filters" role="group" aria-label="按类型筛选">
            <button
              type="button"
              data-testid="brand-media-filter-ALL"
              className={
                shotFilter === 'ALL' ? 'gm-brand-media-pill is-active' : 'gm-brand-media-pill'
              }
              onClick={() => setShotFilter('ALL')}
            >
              全部
            </button>
            {MEDIA_SHOT_TYPES.map((shot) => (
              <button
                key={shot}
                type="button"
                data-testid={`brand-media-filter-${shot}`}
                className={
                  shotFilter === shot ? 'gm-brand-media-pill is-active' : 'gm-brand-media-pill'
                }
                onClick={() => setShotFilter(shot)}
              >
                {MEDIA_SHOT_TYPE_SHORT[shot]}
              </button>
            ))}
          </div>
          <div className="gm-brand-media-toolbar-right">
            <Input
              size="small"
              allowClear
              aria-label="搜索实拍图"
              data-testid="brand-media-search-input"
              placeholder="搜标签或说明"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              className="gm-brand-media-search"
            />
            {untaggedCount > 0 && !readOnly ? (
              <span className="gm-brand-alert-title-row">
                <Button
                  size="small"
                  autoInsertSpace={false}
                  data-testid="brand-media-batch-tag-btn"
                  loading={batchTagging}
                  onClick={() => void handleAutoTagBatch()}
                >
                  补标
                </Button>
                <Explain text={`自动识别 ${untaggedCount} 张未打标实拍图的场景与标签（0 点）。`} />
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Photo Grid */}
      <div className="gm-brand-media-wrap">
        {loading ? (
          <div className="gm-brand-media-grid" aria-busy="true">
            <SignalSkeleton variant="block" height={200} />
            <SignalSkeleton variant="block" height={200} />
            <SignalSkeleton variant="block" height={200} />
          </div>
        ) : error ? (
          <SignalError message={error} onRetry={onRetry} />
        ) : items.length === 0 ? (
          <EmptyState
            size="compact"
            title="暂无图片"
            description="当前品牌尚未上传产品实拍图（上方存储配额为租户下所有品牌共享）。拖入真实产品实拍图自动打标，写作时按主题自动推荐与引用。"
          />
        ) : visibleItems.length === 0 ? (
          <EmptyState
            size="compact"
            title="无匹配图"
            description="当前筛选条件下没有匹配的实拍图，可切换类型或清空搜索词。"
          />
        ) : (
          <div className="gm-brand-media-grid">
            {visibleItems.map((asset) => {
              const isEditing = editingId === asset.id;
              const tags = normalizeMediaTags(asset.tags);
              const shotLabel = asset.shotType ? MEDIA_SHOT_TYPE_SHORT[asset.shotType] : null;
              const status = asset.tagStatus ?? 'NONE';
              const lineName = asset.productLineId
                ? (productLineNameMap.get(asset.productLineId) ?? null)
                : null;

              return (
                <div
                  key={asset.id}
                  className="gm-brand-media-card"
                  data-testid={`brand-media-card-${asset.id}`}
                >
                  <button
                    type="button"
                    className="gm-brand-media-thumb-btn"
                    aria-label={`预览图片 ${asset.title}`}
                    onClick={() => setPreviewAsset(asset)}
                  >
                    <img
                      src={resolveMediaUrl(asset.thumbUrl || asset.url)}
                      alt={asset.title}
                      loading="lazy"
                      className="gm-brand-media-thumb"
                    />
                    {shotLabel ? (
                      <span className="gm-brand-media-shot-badge">{shotLabel}</span>
                    ) : status === 'TAGGING' || status === 'FAILED' ? (
                      <span className="gm-brand-media-shot-badge">
                        {MEDIA_TAG_STATUS_SHORT[status]}
                      </span>
                    ) : null}
                  </button>

                  <div className="gm-brand-media-body">
                    {isEditing ? (
                      <div className="gm-brand-media-alt-edit">
                        <Input
                          size="small"
                          aria-label="图片说明"
                          maxLength={120}
                          value={editingTitle}
                          disabled={savingAlt}
                          onChange={(event) => setEditingTitle(event.target.value)}
                          onPressEnter={() => void handleSaveAlt(asset)}
                        />
                        <select
                          aria-label="画面类型"
                          data-testid={`brand-media-shot-select-${asset.id}`}
                          value={editingShotType}
                          disabled={savingAlt}
                          onChange={(event) =>
                            setEditingShotType(event.target.value as MediaShotType | '')
                          }
                          className="gm-brand-media-select"
                        >
                          <option value="">类型未定</option>
                          {MEDIA_SHOT_TYPES.map((shot) => (
                            <option key={shot} value={shot}>
                              {MEDIA_SHOT_TYPE_SHORT[shot]}
                            </option>
                          ))}
                        </select>
                        <Input
                          size="small"
                          aria-label="图片标签"
                          data-testid={`brand-media-tags-input-${asset.id}`}
                          placeholder={`标签，逗号分隔（最多 ${BRAND_MEDIA_MAX_TAGS} 个）`}
                          value={editingTagsText}
                          disabled={savingAlt}
                          onChange={(event) => setEditingTagsText(event.target.value)}
                        />
                        <Input.TextArea
                          size="small"
                          aria-label="画面描述"
                          data-testid={`brand-media-desc-input-${asset.id}`}
                          rows={2}
                          maxLength={BRAND_MEDIA_DESCRIPTION_MAX_CHARS}
                          placeholder="一句话描述画面内容，便于写作精准匹配"
                          value={editingDescription}
                          disabled={savingAlt}
                          onChange={(event) => setEditingDescription(event.target.value)}
                        />
                        {productLines.length > 0 ? (
                          <select
                            aria-label="所属产品线"
                            data-testid={`brand-media-line-select-${asset.id}`}
                            value={editingProductLineId}
                            disabled={savingAlt}
                            onChange={(event) => setEditingProductLineId(event.target.value)}
                            className="gm-brand-media-select"
                          >
                            <option value="">品牌通用</option>
                            {productLines.map((line) => (
                              <option key={line.id} value={line.id}>
                                {line.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        <div className="gm-brand-media-alt-actions">
                          <Button
                            type="default"
                            size="small"
                            autoInsertSpace={false}
                            loading={savingAlt}
                            onClick={() => void handleSaveAlt(asset)}
                          >
                            保存
                          </Button>
                          <Button
                            size="small"
                            autoInsertSpace={false}
                            data-testid={`brand-media-retag-btn-${asset.id}`}
                            loading={retaggingId === asset.id}
                            disabled={savingAlt}
                            onClick={() => void handleAutoTagSingle(asset)}
                          >
                            识别
                          </Button>
                          <Button
                            size="small"
                            autoInsertSpace={false}
                            disabled={savingAlt}
                            onClick={() => setEditingId(null)}
                          >
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="gm-brand-media-title-row">
                          <span className="gm-brand-media-title" title={asset.title}>
                            {asset.title}
                          </span>
                          <Button
                            type="link"
                            size="small"
                            disabled={readOnly}
                            className="gm-brand-btn-nowrap"
                            onClick={() => startEditing(asset)}
                          >
                            编辑说明
                          </Button>
                        </div>
                        {tags.length > 0 || lineName ? (
                          <div
                            className="gm-brand-media-tags"
                            data-testid={`brand-media-tags-${asset.id}`}
                          >
                            {lineName ? (
                              <span className="gm-brand-media-tag is-line" title={lineName}>
                                {lineName}
                              </span>
                            ) : null}
                            {tags.slice(0, 3).map((tag) => (
                              <span key={tag} className="gm-brand-media-tag" title={tag}>
                                {tag}
                              </span>
                            ))}
                            {tags.length > 3 ? (
                              <span className="gm-brand-media-tag is-more">+{tags.length - 3}</span>
                            ) : null}
                          </div>
                        ) : null}
                      </>
                    )}

                    <div className="gm-brand-media-meta">
                      <span>
                        {formatGalleryBytes(asset.bytes)} · {asset.width}×{asset.height}
                      </span>
                      <Button
                        type="text"
                        size="small"
                        danger
                        autoInsertSpace={false}
                        disabled={readOnly}
                        className="gm-brand-btn-nowrap"
                        onClick={() => handleDeleteAsset(asset)}
                      >
                        删除
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Preview Modal */}
      <Modal
        open={previewAsset !== null}
        title={previewAsset?.title ?? '图片预览'}
        width={720}
        onCancel={() => setPreviewAsset(null)}
        footer={[
          previewAsset && !readOnly ? (
            <Button
              key="retag"
              autoInsertSpace={false}
              loading={retaggingId === previewAsset.id}
              onClick={() => void handleAutoTagSingle(previewAsset)}
            >
              识别
            </Button>
          ) : null,
          <Button key="close" autoInsertSpace={false} onClick={() => setPreviewAsset(null)}>
            关闭
          </Button>,
        ]}
      >
        {previewAsset ? (
          <div className="gm-brand-media-preview">
            <img
              src={resolveMediaUrl(previewAsset.url)}
              alt={previewAsset.title}
              className="gm-brand-media-preview-img"
            />
            {previewAsset.description ? (
              <p className="gm-brand-media-preview-desc">{previewAsset.description}</p>
            ) : null}
            {normalizeMediaTags(previewAsset.tags).length > 0 ? (
              <div className="gm-brand-media-tags">
                {normalizeMediaTags(previewAsset.tags).map((tag) => (
                  <span key={tag} className="gm-brand-media-tag">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="gm-brand-media-preview-meta">
              <StatusBadge
                tone="neutral"
                label={previewAsset.origin === 'AI_INLINE_GEN' ? 'AI 配图' : '实拍上传'}
              />
              {previewAsset.shotType ? (
                <StatusBadge tone="active" label={MEDIA_SHOT_TYPE_SHORT[previewAsset.shotType]} />
              ) : null}
              <span>
                尺寸：{previewAsset.width} × {previewAsset.height}
              </span>
              <span>大小：{formatGalleryBytes(previewAsset.bytes)}</span>
              <span>已引用：{previewAsset.usedCount} 次</span>
              <span>上传：{formatShanghaiDateTime(previewAsset.createdAt)}</span>
            </div>
          </div>
        ) : null}
      </Modal>
    </Section>
  );
}
