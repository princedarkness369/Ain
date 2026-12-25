import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { JordanEyeApi, extractErrorMessage } from '../api/client';
import { IconAlert, IconCamera, IconLeaf, IconSpinner, IconUpload } from './Icons';
import MetricTile, { MetricTileGrid } from './MetricTile';

export default function DiseaseDetectionPanel() {
  const { t, isAr } = useApp();

  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [cropType, setCropType] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((tr) => tr.stop());
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const openCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 40);
    } catch (err) {
      setError(extractErrorMessage(err, 'Camera unavailable in browser.'));
    }
  };

  const captureFromCamera = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 480;
    const scale = Math.max(rawW, rawH) > 1024 ? 1024 / Math.max(rawW, rawH) : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `leaf_capture_${Date.now()}.jpg`, { type: 'image/jpeg' });
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setSelectedFile(file);
        setPreviewUrl(URL.createObjectURL(file));
        setResult(null);
        stopCamera();
      },
      'image/jpeg',
      0.85
    );
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setResult(null);
    setError(null);
  };

  const handleDiagnose = async () => {
    if (!selectedFile) return;
    setLoading(true);
    setError(null);
    try {
      let uploadFile = selectedFile;
      if (!(selectedFile.type === 'image/jpeg' && selectedFile.size <= 160 * 1024)) {
        try {
          const objUrl = URL.createObjectURL(selectedFile);
          const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = objUrl;
          });
          URL.revokeObjectURL(objUrl);
          const w = img.naturalWidth || img.width || 0;
          const h = img.naturalHeight || img.height || 0;
          if (w && h) {
            const scale = Math.max(w, h) > 1024 ? 1024 / Math.max(w, h) : 1;
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(w * scale));
            c.height = Math.max(1, Math.round(h * scale));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.85));
            if (blob && blob.size > 0 && (scale < 1 || blob.size < selectedFile.size)) {
              uploadFile = new File([blob], 'leaf_upload.jpg', { type: 'image/jpeg' });
            }
          }
        } catch {
          uploadFile = selectedFile;
        }
      }
      const res = await JordanEyeApi.diagnoseDisease({
        file: uploadFile,
        cropType: cropType.trim() || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(extractErrorMessage(err, 'Diagnosis request failed.'));
    } finally {
      setLoading(false);
    }
  };

  const heatmapSrc = result?.gradcam_heatmap_base64 || result?.gradcam_image || null;

  return (
    <div className="je-panel-stack">
      <section className="je-card">
        <div className="je-card-head">
          <h3 className="je-card-title">
            <IconLeaf size={17} />
            <span>{t('diseaseTitle')}</span>
          </h3>
        </div>

        <div className="je-form-row" style={{ marginBottom: 12 }}>
          <div className="je-field">
            <label htmlFor="je-crop-opt">{t('cropTypeOptional')}</label>
            <input
              id="je-crop-opt"
              className="je-input"
              placeholder={isAr ? 'مثال: طماطم، زيتون، بطاطا' : 'e.g. Tomato, Olive, Potato'}
              value={cropType}
              onChange={(e) => setCropType(e.target.value)}
            />
          </div>

          <label className="je-btn subtle" style={{ cursor: 'pointer' }}>
            <IconUpload size={15} />
            <span>{t('uploadLeaf')}</span>
            <input type="file" accept="image/*" hidden onChange={handleFileChange} />
          </label>

          {!cameraOpen ? (
            <button type="button" className="je-btn subtle" onClick={openCamera}>
              <IconCamera size={15} />
              <span>{t('useCamera')}</span>
            </button>
          ) : (
            <button type="button" className="je-btn" onClick={stopCamera}>
              <span>{t('stopCamera')}</span>
            </button>
          )}

          <button
            type="button"
            className="je-btn primary"
            disabled={!selectedFile || loading}
            onClick={handleDiagnose}
          >
            {loading ? <IconSpinner size={14} /> : null}
            <span>{loading ? t('diagnosing') : t('diagnoseLeaf')}</span>
          </button>
        </div>

        {cameraOpen ? (
          <div className="je-media-box" style={{ marginBottom: 12 }}>
            <video ref={videoRef} autoPlay playsInline muted />
            <div style={{ padding: 10, display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="je-btn primary" onClick={captureFromCamera}>
                <IconCamera size={14} />
                <span>{t('captureFrame')}</span>
              </button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="je-alert danger" style={{ marginBottom: 12 }}>
            <IconAlert size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        {(previewUrl || heatmapSrc) ? (
          <div className="je-media-grid" style={{ marginBottom: 12 }}>
            {previewUrl ? (
              <div className="je-media-box">
                <img src={previewUrl} alt={t('uploadedLeaf')} />
                <div className="je-media-caption">{t('uploadedLeaf')}</div>
              </div>
            ) : null}
            {heatmapSrc ? (
              <div className="je-media-box">
                <img src={heatmapSrc} alt={t('gradcamHeatmap')} />
                <div className="je-media-caption">{t('gradcamHeatmap')}</div>
              </div>
            ) : null}
          </div>
        ) : null}

        {result ? (
          result.rejected ? (
            <div className="je-alert warning">
              <IconAlert size={16} />
              <div>
                <strong>{isAr ? result.message_ar : result.message_en}</strong>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <MetricTileGrid>
                <MetricTile
                  kind="generic"
                  label={isAr ? 'التشخيص' : 'Diagnosis'}
                  value={isAr ? result.diagnosis_ar || result.diagnosis : result.diagnosis_en || result.prediction}
                  toneOverride={String(result.category || '').toLowerCase().includes('healthy') ? 'green' : 'amber'}
                  statusOverride={result.category || 'Classified'}
                  summaryOverride={result.action_summary_ar || (result.treatment_steps && result.treatment_steps[0]) || ''}
                  technical={{
                    source: 'MobileNetV3 + Grad-CAM',
                    extra: result.leaf_species_en ? `Species: ${result.leaf_species_en}` : null,
                  }}
                />
                <MetricTile
                  kind="confidence"
                  label={t('confidence')}
                  value={
                    result.confidence_pct != null
                      ? Number(result.confidence_pct).toFixed(1)
                      : Math.round(Number(result.confidence || 0) * 100)
                  }
                  numericValue={
                    result.confidence_pct != null
                      ? Number(result.confidence_pct)
                      : Math.round(Number(result.confidence || 0) * 100)
                  }
                  unit="%"
                  toneOverride={Number(result.confidence_pct ?? 70) >= 70 ? 'green' : 'amber'}
                  statusOverride={Number(result.confidence_pct ?? 70) >= 70 ? (isAr ? 'ثقة عالية' : 'High Confidence') : (isAr ? 'ثقة متوسطة' : 'Moderate')}
                  summaryOverride={
                    isAr
                      ? 'تم التحقق من سلامة ورقة النبات وتحديد الفئة المرضية عبر الشبكة العصبية.'
                      : 'Foliar leaf verified and classified via MobileNetV3 with Grad-CAM attribution.'
                  }
                  technical={{
                    source: 'PlantDiseaseNet (MobileNetV3-Large)',
                    extra: result.entropy != null ? `Entropy: ${Number(result.entropy).toFixed(3)}` : null,
                  }}
                />
                <MetricTile
                  kind="generic"
                  label={t('category')}
                  value={(result.category || '—').replace(/_/g, ' ')}
                  toneOverride={String(result.category || '').toLowerCase().includes('healthy') ? 'green' : 'red'}
                  statusOverride={result.category || 'Unknown'}
                  summaryOverride={result.health_status_en || result.health_status_ar || ''}
                />
              </MetricTileGrid>

              {Array.isArray(result.treatment_steps) && result.treatment_steps.length > 0 ? (
                <div>
                  <h4 style={{ margin: '0 0 6px', fontSize: '0.88rem' }}>{t('treatmentSteps')}</h4>
                  <ul style={{ margin: 0, paddingInlineStart: 20, fontSize: '0.84rem', lineHeight: 1.6 }}>
                    {result.treatment_steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}
