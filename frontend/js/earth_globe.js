/**
 * Jordan's Eye (عين الأردن) - 3D WebGL Earth Component
 * Inspired by enesser/earth-webgl & GitHub Enterprise Aesthetic
 *
 * Lightweight, high-performance Three.js Earth with custom atmospheric Fresnel glow,
 * cloud layers, Sentinel-2 polar orbit track, and Jordan basin data nodes.
 */

(function (window) {
  'use strict';

  // Jordan Data Nodes (WGS84 Coordinates)
  const JORDAN_NODES = [
    {
      id: 'deir_alla',
      nameAr: 'دير علا',
      nameEn: 'Deir Alla',
      lat: 32.19,
      lon: 35.60,
      basin: 'الأغوار الوسطى / Central Ghor',
      status: 'Sentinel-2 Active'
    },
    {
      id: 'wadi_araba',
      nameAr: 'وادي عربة',
      nameEn: 'Wadi Araba',
      lat: 29.93,
      lon: 35.17,
      basin: 'الأغوار الجنوبية / Southern Ghor',
      status: 'Rahma Aquifer Node'
    },
    {
      id: 'wadi_rayan',
      nameAr: 'وادي الريان',
      nameEn: 'Wadi Rayan',
      lat: 32.42,
      lon: 35.57,
      basin: 'الأغوار الشمالية / Northern Ghor',
      status: 'Valley Inflow Station'
    },
    {
      id: 'amman',
      nameAr: 'مركز القيادة - عمان',
      nameEn: 'Command Hub - Amman',
      lat: 31.95,
      lon: 35.93,
      basin: 'المركز الوطني / National Center',
      status: 'Command Telemetry Hub'
    }
  ];

  function latLonToVector3(lat, lon, radius) {
    const phi = (90 - lat) * (Math.PI / 180);
    const theta = (lon + 180) * (Math.PI / 180);
    return new THREE.Vector3(
      -radius * Math.sin(phi) * Math.cos(theta),
      radius * Math.cos(phi),
      radius * Math.sin(phi) * Math.sin(theta)
    );
  }

  class EarthGlobe {
    constructor(container, options = {}) {
      this.container = typeof container === 'string' ? document.getElementById(container) : container;
      if (!this.container) return;

      this.options = Object.assign({
        colorMap: '/assets/earth/ColorMap.jpg',
        bumpMap: '/assets/earth/BumpMap.jpg',
        cloudsMap: '/assets/earth/Clouds.png',
        autoRotate: true,
        rotationSpeed: 0.0012,
        cloudSpeed: 0.0018,
        satelliteSpeed: 0.008,
        atmosphereColor: 0x19C37D,
        showHud: true,
        onNodeSelect: null
      }, options);

      this.scene = null;
      this.camera = null;
      this.renderer = null;
      this.earthGroup = null;
      this.earthMesh = null;
      this.cloudsMesh = null;
      this.atmosphereMesh = null;
      this.orbitLine = null;
      this.satelliteDot = null;
      this.nodeMarkers = [];

      this.isDragging = false;
      this.previousMousePosition = { x: 0, y: 0 };
      this.targetRotation = { x: 0.35, y: -1.85 }; // Initial angle facing Jordan
      this.currentRotation = { x: 0.35, y: -1.85 };
      this.animId = null;
      this.satAngle = 0;
      this.pulseTime = 0;

      this.init();
    }

    init() {
      if (!window.THREE) {
        console.warn('Three.js not loaded. EarthGlobe fallback active.');
        this.renderCanvas2DFallback();
        return;
      }

      this.container.innerHTML = '';
      this.container.classList.add('earth-globe-wrapper');

      // Grid background
      const grid = document.createElement('div');
      grid.className = 'earth-ambient-grid';
      this.container.appendChild(grid);

      // Canvas
      const width = this.container.clientWidth || 400;
      const height = this.container.clientHeight || 400;

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 1000);
      this.camera.position.z = 5.2;

      try {
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.domElement.className = 'earth-globe-canvas';
        this.renderer.domElement.style.touchAction = 'pan-y';
        this.container.style.touchAction = 'pan-y';
        this.container.appendChild(this.renderer.domElement);
      } catch (err) {
        console.warn('WebGL init failed, using 2D fallback:', err);
        this.renderCanvas2DFallback();
        return;
      }

      // Lights
      const ambientLight = new THREE.AmbientLight(0xFFFFFF, 0.55);
      this.scene.add(ambientLight);

      const sunLight = new THREE.DirectionalLight(0xFFFFFF, 1.25);
      sunLight.position.set(5, 3, 5);
      this.scene.add(sunLight);

      // Root Earth Group for unified rotation
      this.earthGroup = new THREE.Group();
      this.earthGroup.rotation.x = this.currentRotation.x;
      this.earthGroup.rotation.y = this.currentRotation.y;
      this.scene.add(this.earthGroup);

      // 1. Earth Sphere
      const textureLoader = new THREE.TextureLoader();
      const radius = 2.0;
      const sphereGeo = new THREE.SphereGeometry(radius, 48, 48);

      const earthMat = new THREE.MeshPhongMaterial({
        color: 0xDDDDDD,
        specular: 0x111111,
        shininess: 8
      });

      // Load low-res textures asynchronously
      textureLoader.load(this.options.colorMap, (tex) => {
        earthMat.map = tex;
        earthMat.needsUpdate = true;
      }, undefined, () => {
        // Fallback procedural styling if texture not yet loaded
        earthMat.color.setHex(0x133826);
      });

      textureLoader.load(this.options.bumpMap, (bump) => {
        earthMat.bumpMap = bump;
        earthMat.bumpScale = 0.04;
        earthMat.needsUpdate = true;
      });

      this.earthMesh = new THREE.Mesh(sphereGeo, earthMat);
      this.earthGroup.add(this.earthMesh);

      // 2. Cloud Layer
      const cloudGeo = new THREE.SphereGeometry(radius + 0.025, 40, 40);
      const cloudMat = new THREE.MeshLambertMaterial({
        transparent: true,
        opacity: 0.35,
        blending: THREE.AdditiveBlending
      });
      textureLoader.load(this.options.cloudsMap, (cTex) => {
        cloudMat.map = cTex;
        cloudMat.needsUpdate = true;
      });
      this.cloudsMesh = new THREE.Mesh(cloudGeo, cloudMat);
      this.earthGroup.add(this.cloudsMesh);

      // 3. Atmosphere Fresnel Glow (Jordan's Eye Brand Emerald)
      const atmosGeo = new THREE.SphereGeometry(radius + 0.09, 40, 40);
      const atmosMat = new THREE.ShaderMaterial({
        vertexShader: `
          varying vec3 vNormal;
          void main() {
            vNormal = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec3 vNormal;
          void main() {
            float intensity = pow(0.62 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 2.2);
            vec3 emerald = vec3(0.063, 0.725, 0.506);
            vec3 cyan = vec3(0.220, 0.741, 0.973);
            vec3 tint = mix(emerald, cyan, 0.35);
            gl_FragColor = vec4(tint, intensity * 0.28);
          }
        `,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        transparent: true
      });
      this.atmosphereMesh = new THREE.Mesh(atmosGeo, atmosMat);
      this.earthGroup.add(this.atmosphereMesh);

      // 4. Sentinel-2 Orbital Ring & Satellite Tracker
      this.buildSentinelOrbit(radius);

      // 5. Jordan Basin Nodes
      this.buildJordanNodes(radius);

      // 6. HUD UI
      if (this.options.showHud) {
        this.buildHud();
      }

      // Event Listeners
      this.bindEvents();

      // Start animation loop
      this.animate();
    }

    buildSentinelOrbit(earthRadius) {
      const orbitRadius = earthRadius + 0.45;
      const points = [];
      const segments = 120;
      for (let i = 0; i <= segments; i++) {
        const theta = (i / segments) * Math.PI * 2;
        points.push(new THREE.Vector3(Math.cos(theta) * orbitRadius, 0, Math.sin(theta) * orbitRadius));
      }
      const orbitGeo = new THREE.BufferGeometry().setFromPoints(points);
      const orbitMat = new THREE.LineBasicMaterial({
        color: 0x19C37D,
        transparent: true,
        opacity: 0.35
      });
      this.orbitLine = new THREE.Line(orbitGeo, orbitMat);
      // Tilt orbit ~98.6° for Sun-synchronous polar orbit
      this.orbitLine.rotation.x = Math.PI * 0.48;
      this.orbitLine.rotation.y = Math.PI * 0.18;
      this.scene.add(this.orbitLine);

      // Satellite Dot
      const satGeo = new THREE.SphereGeometry(0.045, 12, 12);
      const satMat = new THREE.MeshBasicMaterial({ color: 0xFFFFFF });
      this.satelliteDot = new THREE.Mesh(satGeo, satMat);
      this.scene.add(this.satelliteDot);
    }

    buildJordanNodes(earthRadius) {
      JORDAN_NODES.forEach((node) => {
        const pos = latLonToVector3(node.lat, node.lon, earthRadius + 0.015);

        const nodeGroup = new THREE.Group();
        nodeGroup.position.copy(pos);

        // Core marker point
        const dotGeo = new THREE.SphereGeometry(0.028, 12, 12);
        const dotMat = new THREE.MeshBasicMaterial({ color: 0x19C37D });
        const dotMesh = new THREE.Mesh(dotGeo, dotMat);
        nodeGroup.add(dotMesh);

        // Pulsing ring
        const ringGeo = new THREE.RingGeometry(0.035, 0.05, 24);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0x19C37D,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.8
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.lookAt(pos.clone().multiplyScalar(2));
        nodeGroup.add(ringMesh);

        this.earthGroup.add(nodeGroup);

        this.nodeMarkers.push({
          data: node,
          group: nodeGroup,
          ring: ringMesh
        });
      });
    }

    buildHud() {
      // Header badge
      const header = document.createElement('div');
      header.className = 'earth-hud-header';
      header.innerHTML = `
        <div class="earth-hud-badge">
          <span class="earth-pulse-dot"></span>
          <span>SENTINEL-2 // 10M SPATIAL RESOLUTION</span>
        </div>
      `;
      this.container.appendChild(header);

      // Footer telemetry + interactive basin selector
      const footer = document.createElement('div');
      footer.className = 'earth-hud-footer';

      const nodesStrip = document.createElement('div');
      nodesStrip.className = 'earth-nodes-strip';
      JORDAN_NODES.forEach((node) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'earth-node-pill';
        pill.innerHTML = `
          <span class="node-status-dot"></span>
          <span>${document.documentElement.lang === 'ar' ? node.nameAr : node.nameEn}</span>
        `;
        pill.addEventListener('click', (e) => {
          e.stopPropagation();
          this.focusOnLocation(node.lat, node.lon);
          nodesStrip.querySelectorAll('.earth-node-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          if (typeof this.options.onNodeSelect === 'function') {
            this.options.onNodeSelect(node);
          }
        });
        nodesStrip.appendChild(pill);
      });

      const telemBox = document.createElement('div');
      telemBox.className = 'earth-telemetry-box';
      telemBox.innerHTML = `
        <div>ORBIT: <span class="earth-telemetry-val">SUN-SYNC 786KM</span></div>
        <div>BASIN: <span class="earth-telemetry-val" id="earth-active-basin">DEIR ALLA</span></div>
      `;

      footer.appendChild(nodesStrip);
      footer.appendChild(telemBox);
      this.container.appendChild(footer);
    }

    focusOnLocation(lat, lon) {
      // Rotate earthGroup so target coordinates face camera (+Z)
      const targetY = -((lon + 180) * (Math.PI / 180)) + Math.PI / 2;
      const targetX = (lat * (Math.PI / 180));
      this.targetRotation.y = targetY;
      this.targetRotation.x = targetX;
    }

    bindEvents() {
      const el = this.renderer.domElement;

      const onPointerDown = (e) => {
        if (e.touches && e.touches.length > 1) return;
        this.isDragging = true;
        this.previousMousePosition = {
          x: e.clientX || (e.touches && e.touches[0].clientX) || 0,
          y: e.clientY || (e.touches && e.touches[0].clientY) || 0
        };
      };

      const onPointerMove = (e) => {
        if (!this.isDragging) return;
        if (e.touches && e.touches.length > 1) {
          this.isDragging = false;
          return;
        }
        const clientX = e.clientX || (e.touches && e.touches[0].clientX) || 0;
        const clientY = e.clientY || (e.touches && e.touches[0].clientY) || 0;
        const deltaX = clientX - this.previousMousePosition.x;
        const deltaY = clientY - this.previousMousePosition.y;

        this.targetRotation.y += deltaX * 0.006;
        this.targetRotation.x += deltaY * 0.004;
        this.targetRotation.x = Math.max(-Math.PI * 0.35, Math.min(Math.PI * 0.35, this.targetRotation.x));

        this.previousMousePosition = { x: clientX, y: clientY };
      };

      const onPointerUp = () => {
        this.isDragging = false;
      };

      el.addEventListener('mousedown', onPointerDown);
      window.addEventListener('mousemove', onPointerMove);
      window.addEventListener('mouseup', onPointerUp);

      el.addEventListener('touchstart', onPointerDown, { passive: true });
      window.addEventListener('touchmove', onPointerMove, { passive: true });
      window.addEventListener('touchend', onPointerUp);

      // Resize
      window.addEventListener('resize', () => this.onResize());
    }

    onResize() {
      if (!this.container || !this.renderer || !this.camera) return;
      const width = this.container.clientWidth;
      const height = this.container.clientHeight;
      if (width === 0 || height === 0) return;
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height);
    }

    animate() {
      this.animId = requestAnimationFrame(() => this.animate());

      // Auto rotation when idle
      if (this.options.autoRotate && !this.isDragging) {
        this.targetRotation.y += this.options.rotationSpeed;
      }

      // Smooth damping (lerp)
      this.currentRotation.x += (this.targetRotation.x - this.currentRotation.x) * 0.08;
      this.currentRotation.y += (this.targetRotation.y - this.currentRotation.y) * 0.08;

      if (this.earthGroup) {
        this.earthGroup.rotation.x = this.currentRotation.x;
        this.earthGroup.rotation.y = this.currentRotation.y;
      }

      // Clouds independent subtle motion
      if (this.cloudsMesh) {
        this.cloudsMesh.rotation.y += this.options.cloudSpeed;
      }

      // Satellite orbit animation
      this.satAngle += this.options.satelliteSpeed;
      if (this.satelliteDot && this.orbitLine) {
        const orbitRadius = 2.45;
        const localPos = new THREE.Vector3(
          Math.cos(this.satAngle) * orbitRadius,
          0,
          Math.sin(this.satAngle) * orbitRadius
        );
        localPos.applyEuler(this.orbitLine.rotation);
        this.satelliteDot.position.copy(localPos);
      }

      // Pulsing node markers
      this.pulseTime += 0.045;
      const pulseScale = 1.0 + Math.sin(this.pulseTime) * 0.35;
      const pulseOpacity = 0.5 + Math.cos(this.pulseTime) * 0.35;
      this.nodeMarkers.forEach((item) => {
        if (item.ring) {
          item.ring.scale.set(pulseScale, pulseScale, 1);
          item.ring.material.opacity = pulseOpacity;
        }
      });

      if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
    }

    renderCanvas2DFallback() {
      this.container.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#19C37D;text-align:center;padding:24px;">
          <div style="width:180px;height:180px;border-radius:50%;border:2px solid #19C37D;display:flex;align-items:center;justify-content:center;box-shadow:0 0 30px rgba(25,195,125,0.25);">
            <div style="font-family:monospace;font-size:0.8rem;font-weight:700;">JORDAN'S EYE<br>EARTH 3D</div>
          </div>
        </div>
      `;
    }

    destroy() {
      if (this.animId) cancelAnimationFrame(this.animId);
      if (this.renderer) {
        this.renderer.dispose();
        if (this.renderer.domElement && this.renderer.domElement.parentNode) {
          this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
        }
      }
      this.scene = null;
      this.camera = null;
    }
  }

  window.EarthGlobe = EarthGlobe;

})(window);

