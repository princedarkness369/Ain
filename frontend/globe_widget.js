/**
 * Jordan's Eye (عين الأردن) - Interactive 3D Earth Globe Widget
 * Renders the realistic textured 3D Earth globe via Globe.gl (Jordan3DGlobe)
 * or EarthGlobe (Three.js), centered on Jordan (31.85° N, 35.85° E).
 */

(function (window) {
  'use strict';

  var JORDAN_MARKERS = [
    { name: 'وادي الريان', location: [32.42, 35.57], size: 0.11 },
    { name: 'دير علا', location: [32.19, 35.60], size: 0.11 },
    { name: 'وادي عربة', location: [29.93, 35.17], size: 0.11 }
  ];

  var activeLoadingGlobe = null;

  function renderTexturedFallback(container) {
    container.innerHTML = [
      '<div style="width:320px;height:320px;max-width:100%;aspect-ratio:1/1;border-radius:50%;position:relative;overflow:hidden;',
      'background:radial-gradient(circle at 35% 30%, rgba(16,185,129,0.12), rgba(56,189,248,0.06) 45%, rgba(7,17,14,0.65) 78%), url(\'assets/earth/earth-blue-marble.jpg\') center/cover no-repeat;',
      'box-shadow:0 0 28px rgba(16,185,129,0.18), 0 0 48px rgba(56,189,248,0.10), inset -24px -20px 44px rgba(0,0,0,0.65);border:1px solid rgba(16,185,129,0.24);">',
      '<div style="position:absolute;bottom:14px;left:50%;transform:translateX(-50%);background:rgba(7,17,14,0.82);color:#F8FAFC;',
      'padding:4px 12px;border-radius:9999px;font-size:11px;white-space:nowrap;border:1px solid rgba(52,211,153,0.4);">',
      '31.85° N, 35.85° E · Jordan | الأردن',
      '</div></div>'
    ].join('');
  }

  var JordanGlobe = {
    JORDAN_MARKERS: JORDAN_MARKERS,

    /**
     * Mounts the realistic textured 3D Earth globe inside a container element.
     */
    mount: function (target, options, _retryCount) {
      options = options || {};
      var retryCount = _retryCount || 0;
      var container = typeof target === 'string' ? document.querySelector(target) : target;
      if (!container) return null;

      // Primary: Globe.gl realistic textured 3D Earth centered on Jordan
      if (window.Jordan3DGlobe && typeof window.Globe !== 'undefined') {
        return window.Jordan3DGlobe.init(container, {
          lat: typeof options.lat === 'number' ? options.lat : 31.85,
          lng: typeof options.lng === 'number' ? options.lng : (typeof options.lon === 'number' ? options.lon : 35.85),
          altitude: typeof options.altitude === 'number' ? options.altitude : 1.7,
          autoRotate: options.autoRotate !== false,
          autoRotateSpeed: typeof options.autoRotateSpeed === 'number' ? options.autoRotateSpeed : 0.55,
          enableZoom: options.enableZoom !== false,
          atmosphereColor: options.atmosphereColor || '#2DD4BF',
          atmosphereAltitude: typeof options.atmosphereAltitude === 'number' ? options.atmosphereAltitude : 0.08
        });
      }

      // Secondary: Three.js EarthGlobe if loaded
      if (window.EarthGlobe && window.THREE) {
        return new window.EarthGlobe(container, options);
      }

      // Retry briefly if Globe.gl script is still initializing
      if (retryCount < 20) {
        setTimeout(function () {
          JordanGlobe.mount(target, options, retryCount + 1);
        }, 50);
        return null;
      }

      // Textured Earth fallback if WebGL / Globe.gl is unavailable
      renderTexturedFallback(container);
      return {
        destroy: function () {
          if (container) container.innerHTML = '';
        }
      };
    },

    /**
     * Displays a floating interactive 3D Globe loading overlay
     */
    showLoadingOverlay: function (title, subtitle) {
      title = title || 'جاري معالجة المؤشرات الفضائية والاتصال بالنظام...';
      subtitle = subtitle || 'يمكنك تحريك الكرة الأرضية ثلاثية الأبعاد أثناء التحميل...';

      JordanGlobe.hideLoadingOverlay();

      var overlay = document.createElement('div');
      overlay.id = 'jordan-globe-loading-overlay';
      overlay.className = 'globe-loading-overlay';
      overlay.innerHTML = [
        '<div class="globe-loading-card">',
        '  <div class="globe-canvas-wrapper" id="loading-globe-container"></div>',
        '  <div class="globe-loading-title">' + title + '</div>',
        '  <div class="globe-loading-subtitle">' + subtitle + '</div>',
        '  <div class="globe-loading-bar-wrapper">',
        '    <div class="globe-loading-bar-indicator"></div>',
        '  </div>',
        '</div>'
      ].join('');

      document.body.appendChild(overlay);

      setTimeout(function () {
        overlay.classList.add('active');
        activeLoadingGlobe = JordanGlobe.mount('#loading-globe-container', {
          lat: 31.85,
          lng: 35.85,
          altitude: 1.85
        });
      }, 20);
    },

    /**
     * Hides the floating 3D Globe loading overlay
     */
    hideLoadingOverlay: function () {
      var existing = document.getElementById('jordan-globe-loading-overlay');
      if (existing) {
        existing.classList.remove('active');
        if (activeLoadingGlobe && activeLoadingGlobe.destroy) {
          activeLoadingGlobe.destroy();
          activeLoadingGlobe = null;
        }
        setTimeout(function () {
          if (existing.parentNode) existing.parentNode.removeChild(existing);
        }, 300);
      }
    }
  };

  window.JordanGlobe = JordanGlobe;

})(typeof window !== 'undefined' ? window : this);
