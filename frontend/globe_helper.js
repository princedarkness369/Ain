/**
 * Jordan's Eye (عين الأردن) - Official Globe.gl 3D Earth Initializer
 * Realistic textured Earth with atmospheric glow, Jordan-centered POV (31.85° N, 35.85° E),
 * interactive drag rotation, and markers for Jordan's three study basins.
 */

(function (window) {
  'use strict';

  var JORDAN_BASINS = [
    {
      id: 'wadi_rayan',
      name: 'وادي الريان',
      nameEn: 'Wadi Al-Rayyan',
      lat: 32.42,
      lng: 35.57,
      size: 0.4,
      color: '#10B981',
      desc: 'الأغوار الشمالية · 32.42° N, 35.57° E'
    },
    {
      id: 'deir_alla',
      name: 'دير علا',
      nameEn: 'Deir Alla',
      lat: 32.19,
      lng: 35.60,
      size: 0.4,
      color: '#34D399',
      desc: 'الأغوار الوسطى · 32.19° N, 35.60° E'
    },
    {
      id: 'wadi_araba',
      name: 'وادي عربة',
      nameEn: 'Wadi Araba',
      lat: 29.93,
      lng: 35.17,
      size: 0.4,
      color: '#38BDF8',
      desc: 'الأغوار الجنوبية (حوض رحمة) · 29.93° N, 35.17° E'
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
    var width = container.clientWidth || 450;
    var height = container.clientHeight || 450;

    var earthImg = options.globeImageUrl || 'assets/earth/earth-blue-marble.jpg';
    var bumpImg = options.bumpImageUrl || 'assets/earth/earth-topology.png';

    var myGlobe = window.Globe()(container)
      .width(width)
      .height(height)
      .backgroundColor('rgba(0,0,0,0)')
      .globeImageUrl(earthImg)
      .bumpImageUrl(bumpImg)
      .showAtmosphere(true)
      .atmosphereColor(options.atmosphereColor || '#2DD4BF')
      .atmosphereAltitude(typeof options.atmosphereAltitude === 'number' ? options.atmosphereAltitude : 0.08)
      .pointsData(JORDAN_BASINS)
      .pointLat('lat')
      .pointLng('lng')
      .pointColor('color')
      .pointAltitude(0.05)
      .pointRadius(options.pointRadius || 0.36)
      .pointLabel(function (d) {
        return '<div style="background:rgba(7,17,14,0.9);color:#F8FAFC;padding:6px 10px;border-radius:8px;border:1px solid rgba(52,211,153,0.45);font-size:12px;direction:rtl;">' +
          '<strong style="color:#34D399;">' + d.name + '</strong><br>' +
          '<span style="color:#CBD5E1;">' + d.desc + '</span>' +
          '</div>';
      })
      .labelsData(JORDAN_BASINS)
      .labelLat('lat')
      .labelLng('lng')
      .labelText('name')
      .labelSize(1.35)
      .labelDotRadius(0.35)
      .labelColor(function () { return '#F8FAFC'; })
      .labelResolution(2)
      .labelAltitude(0.065);

    // Center camera directly on Jordan (31.85° N, 35.85° E)
    myGlobe.pointOfView({
      lat: typeof options.lat === 'number' ? options.lat : 31.85,
      lng: typeof options.lng === 'number' ? options.lng : (typeof options.lon === 'number' ? options.lon : 35.85),
      altitude: typeof options.altitude === 'number' ? options.altitude : 1.7
    }, 0);

    // Interactive drag rotation + smooth auto-rotation
    var controls = myGlobe.controls();
    if (controls) {
      controls.autoRotate = options.autoRotate !== false;
      controls.autoRotateSpeed = typeof options.autoRotateSpeed === 'number' ? options.autoRotateSpeed : 0.55;
      controls.enableZoom = options.enableZoom !== false;
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
    }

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
    BASINS: JORDAN_BASINS
  };

})(typeof window !== 'undefined' ? window : this);
