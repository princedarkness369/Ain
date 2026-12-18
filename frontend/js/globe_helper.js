/**
 * Jordan's Eye (عين الأردن) - Official Globe.gl 3D Earth Initializer
 * Realistic textured Earth with atmospheric glow, Jordan-centered POV (31.95° N, 35.91° E),
 * locked camera scale/distance (zoom permanently disabled so page scroll passes through smoothly).
 */

(function (window) {
  'use strict';

  var JORDAN_HUB_NODES = [
    {
      id: 'jordan_center',
      name: 'الأردن · رصد وطني شامل',
      nameEn: 'Jordan · Nationwide Telemetry',
      lat: 31.95,
      lng: 35.91,
      size: 0.42,
      color: '#10A37F',
      desc: '31.95° N, 35.91° E · Sentinel-2 (10m)'
    }
  ];

  function initGlobe(mountTarget, options) {
    options = options || {};
    var container = typeof mountTarget === 'string'
      ? (document.getElementById(mountTarget.replace(/^#/, '')) || document.querySelector(mountTarget))
      : mountTarget;

    if (!container) {
      console.warn('Globe mount container not found:', mountTarget);
      return null;
    }

    if (typeof window.Globe === 'undefined') {
      console.error('Globe.gl library not loaded.');
      return null;
    }

    container.innerHTML = '';
    container.style.touchAction = 'pan-y';
    var width = container.clientWidth || 440;
    var height = container.clientHeight || 440;

    var earthImg = options.globeImageUrl || 'assets/earth/earth-blue-marble.jpg';
    var bumpImg = options.bumpImageUrl || 'assets/earth/earth-topology.png';

    var myGlobe = window.Globe()(container)
      .width(width)
      .height(height)
      .backgroundColor('rgba(0,0,0,0)')
      .globeImageUrl(earthImg)
      .bumpImageUrl(bumpImg)
      .showAtmosphere(true)
      .atmosphereColor(options.atmosphereColor || '#10A37F')
      .atmosphereAltitude(typeof options.atmosphereAltitude === 'number' ? options.atmosphereAltitude : 0.08)
      .pointsData(JORDAN_HUB_NODES)
      .pointLat('lat')
      .pointLng('lng')
      .pointColor('color')
      .pointAltitude(0.04)
      .pointRadius(options.pointRadius || 0.42)
      .pointLabel(function (d) {
        var isAr = !window.I18N || window.I18N.lang === 'ar';
        var title = isAr ? d.name : d.nameEn;
        return '<div style="background:rgba(11,19,16,0.92);color:#F0FDF4;padding:6px 10px;border-radius:8px;border:1px solid rgba(16,163,127,0.45);font-size:12px;">' +
          '<strong style="color:#34D399;">' + title + '</strong><br>' +
          '<span style="color:#BCE0D1;font-family:monospace;">' + d.desc + '</span>' +
          '</div>';
      });

    // Center camera directly on Jordan (31.95° N, 35.91° E) at fixed altitude
    myGlobe.pointOfView({
      lat: typeof options.lat === 'number' ? options.lat : 31.95,
      lng: typeof options.lng === 'number' ? options.lng : (typeof options.lon === 'number' ? options.lon : 35.91),
      altitude: typeof options.altitude === 'number' ? options.altitude : 1.75
    }, 0);

    // Lock camera scale/radius permanently: disable zoom, pan, and wheel hijack
    var controls = myGlobe.controls();
    if (controls) {
      controls.autoRotate = options.autoRotate !== false;
      controls.autoRotateSpeed = typeof options.autoRotateSpeed === 'number' ? options.autoRotateSpeed : 0.48;
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;

      var camera = typeof myGlobe.camera === 'function' ? myGlobe.camera() : null;
      var lockedDistance = camera && camera.position ? camera.position.length() : 275;
      if (Number.isFinite(lockedDistance) && lockedDistance > 0) {
        controls.minDistance = lockedDistance;
        controls.maxDistance = lockedDistance;
      }
      if (controls.domElement) {
        controls.domElement.style.touchAction = 'pan-y';
      }
    }

    container.querySelectorAll('canvas').forEach(function (cv) {
      cv.style.touchAction = 'pan-y';
    });

    var onResize = function () {
      if (container && container.clientWidth && container.clientHeight) {
        myGlobe.width(container.clientWidth).height(container.clientHeight);
      }
    };
    window.addEventListener('resize', onResize);

    myGlobe.destroy = function () {
      window.removeEventListener('resize', onResize);
      if (typeof myGlobe._destructor === 'function') {
        myGlobe._destructor();
      }
      if (container) {
        container.innerHTML = '';
      }
    };

    return myGlobe;
  }

  window.Jordan3DGlobe = {
    init: initGlobe,
    BASINS: JORDAN_HUB_NODES
  };

})(typeof window !== 'undefined' ? window : this);
