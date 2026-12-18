/**
 * Jordan's Eye - Unified Ambient Botanical Backdrop
 * Mounts moving blurred emerald/mint gradient orbs (#10A37F, #6EE7B7, #A7F3D0)
 * and subtle falling botanical leaf SVG silhouettes across web views.
 */
(function (window, document) {
  'use strict';

  function mountAmbientOrbs() {
    if (document.getElementById('je-ambient-orbs-layer')) return;
    var orbs = document.createElement('div');
    orbs.id = 'je-ambient-orbs-layer';
    orbs.className = 'je-ambient-orbs';
    orbs.setAttribute('aria-hidden', 'true');
    orbs.innerHTML =
      '<div class="je-orb je-orb-1"></div>' +
      '<div class="je-orb je-orb-2"></div>' +
      '<div class="je-orb je-orb-3"></div>';
    document.body.prepend(orbs);
  }

  function mountBotanicalLeaves() {
    mountAmbientOrbs();
    if (document.getElementById('je-botanical-leaves-layer')) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    var layer = document.createElement('div');
    layer.id = 'je-botanical-leaves-layer';
    layer.className = 'je-botanical-leaves-layer';
    layer.setAttribute('aria-hidden', 'true');

    var leaves = [
      { left: '4%',  size: 20, dur: '15s', delay: '0s',    sway: '38px',  op: '0.28' },
      { left: '11%', size: 15, dur: '19s', delay: '-3s',   sway: '-26px', op: '0.22' },
      { left: '18%', size: 22, dur: '17s', delay: '-7s',   sway: '42px',  op: '0.30' },
      { left: '25%', size: 14, dur: '22s', delay: '-11s',  sway: '-30px', op: '0.20' },
      { left: '32%', size: 21, dur: '16s', delay: '-4s',   sway: '34px',  op: '0.26' },
      { left: '40%', size: 17, dur: '20s', delay: '-9s',   sway: '-36px', op: '0.24' },
      { left: '48%', size: 24, dur: '18s', delay: '-2s',   sway: '44px',  op: '0.28' },
      { left: '56%', size: 16, dur: '23s', delay: '-13s',  sway: '-28px', op: '0.21' },
      { left: '64%', size: 20, dur: '16s', delay: '-6s',   sway: '32px',  op: '0.27' },
      { left: '72%', size: 15, dur: '21s', delay: '-10s',  sway: '-40px', op: '0.22' },
      { left: '80%', size: 23, dur: '17s', delay: '-15s',  sway: '28px',  op: '0.29' },
      { left: '88%', size: 16, dur: '24s', delay: '-5s',   sway: '-24px', op: '0.23' },
      { left: '94%', size: 19, dur: '18s', delay: '-12s',  sway: '30px',  op: '0.25' },
      { left: '22%', size: 18, dur: '25s', delay: '-17s',  sway: '24px',  op: '0.18' },
      { left: '68%', size: 18, dur: '24s', delay: '-19s',  sway: '-34px', op: '0.19' }
    ];

    function populateLeaves(targetLayer, list) {
      var svgNS = 'http://www.w3.org/2000/svg';
      list.forEach(function (cfg, idx) {
        var wrap = document.createElement('span');
        wrap.className = 'je-botanical-leaf';
        wrap.style.left = cfg.left;
        wrap.style.setProperty('--dur', cfg.dur);
        wrap.style.setProperty('--delay', cfg.delay);
        wrap.style.setProperty('--sway', cfg.sway);
        wrap.style.setProperty('--op', cfg.op);

        var svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', String(cfg.size));
        svg.setAttribute('height', String(cfg.size));
        svg.setAttribute('aria-hidden', 'true');

        var leafPath = document.createElementNS(svgNS, 'path');
        leafPath.setAttribute(
          'd',
          idx % 3 === 0
            ? 'M19 4C11.5 4.3 5.7 9.6 5 17.6c3.8-.3 7.5-1.9 10.2-4.6C17.8 10.4 19 7.2 19 4z'
            : (idx % 3 === 1
              ? 'M17.5 3.5C11 5.2 6.8 10.2 6.5 18c3.6-1 6.7-3.1 8.8-6.1 1.7-2.4 2.4-5.3 2.2-8.4z'
              : 'M20 5c-6.5 0-12 4.5-13.5 11.5 4.2-.2 8.2-1.8 10.8-4.7C19.2 9.8 20 7.4 20 5z')
        );
        leafPath.setAttribute('fill', 'currentColor');

        var vein = document.createElementNS(svgNS, 'path');
        vein.setAttribute('d', 'M5.5 18.5C9.5 14.5 13 10.5 17.5 5.5');
        vein.setAttribute('fill', 'none');
        vein.setAttribute('stroke', 'currentColor');
        vein.setAttribute('stroke-width', '1.15');
        vein.setAttribute('stroke-linecap', 'round');

        svg.appendChild(leafPath);
        svg.appendChild(vein);
        wrap.appendChild(svg);
        targetLayer.appendChild(wrap);
      });
    }

    populateLeaves(layer, leaves);
    document.body.prepend(layer);

    // On Login/Register, also mount dense layered leaves directly inside the daylight globe pane behind the 3D globe
    var globePane = document.querySelector('.auth-globe-pane');
    if (globePane && !document.getElementById('je-globe-leaves-layer')) {
      var paneLayer = document.createElement('div');
      paneLayer.id = 'je-globe-leaves-layer';
      paneLayer.className = 'je-botanical-leaves-layer';
      paneLayer.style.position = 'absolute';
      paneLayer.style.zIndex = '1';
      paneLayer.setAttribute('aria-hidden', 'true');
      populateLeaves(paneLayer, leaves.slice(0, 12));
      globePane.prepend(paneLayer);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountBotanicalLeaves);
  } else {
    mountBotanicalLeaves();
  }
})(window, document);
