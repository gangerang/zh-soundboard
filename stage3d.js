// The ground, light and camera that units stand in
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { texture } from "./unit3d.js";

const TILE = 60, REACH = 420;
export const DUST = { desert: [.78, .64, .42], snow: [.95, .96, 1], city: [.6, .6, .6], grass: [.5, .45, .32] };

export class Stage {
  constructor(view) {
    this.scene = new THREE.Scene();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    view.prepend(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 2400);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, enablePan: false, maxPolarAngle: Math.PI * .49, autoRotateSpeed: 1.6 });
    this.sky = new THREE.HemisphereLight(0xffffff, 0x8a7a60, 1.5);
    this.sun = new THREE.DirectionalLight(0xfff2dc, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.normalBias = .1;
    this.scene.add(this.sky, this.sun, this.sun.target);

    // The ground fades out towards the edge, so the page's colour shows behind it
    const c = document.createElement("canvas"), g = c.getContext("2d");
    c.width = c.height = 256;
    const fade = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    fade.addColorStop(0, "#fff"); fade.addColorStop(.45, "#fff"); fade.addColorStop(1, "#000");
    g.fillStyle = fade;
    g.fillRect(0, 0, 256, 256);
    const shape = new THREE.PlaneGeometry(REACH * 2, REACH * 2);
    this.shade = new THREE.Mesh(shape, new THREE.ShadowMaterial({ opacity: .35 }));
    this.ground = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ alphaMap: new THREE.CanvasTexture(c), transparent: true, roughness: 1 }));
    for (const m of [this.shade, this.ground]) {
      m.rotation.x = -Math.PI / 2;
      m.receiveShadow = true;
      m.renderOrder = -1;
      this.scene.add(m);
    }
    this.slide = new THREE.Vector2();
    this.centre = new THREE.Vector3();
  }
  setPlace(place, night) {
    this.place = place;
    this.ground.visible = place !== "none";
    this.shade.visible = place === "none";
    if (place !== "none") {
      const map = texture("ground_" + place);
      map.repeat.set(REACH * 2 / TILE, REACH * 2 / TILE);
      map.anisotropy = 8;
      this.ground.material.map = map;
      this.ground.material.needsUpdate = true;
    }
    this.sky.intensity = night ? .55 : 1.5;
    this.sky.color.set(night ? 0x8fa8e8 : 0xffffff);
    this.sky.groundColor.set(night ? 0x1c2238 : place === "snow" ? 0xc8d4e0 : 0x8a7a60);
    this.sun.intensity = night ? .7 : 2.6;
    this.sun.color.set(night ? 0x9db8ff : 0xfff2dc);
    this.renderer.domElement.style.filter = "";
  }
  // Keeps the ground, light and shadows around a point, and slides the ground under a unit that's driving on the spot
  follow(at, reach) {
    this.centre.copy(at);
    for (const m of [this.ground, this.shade]) m.position.set(at.x, 0, at.z);
    this.ground.material.map?.offset.set((at.x + this.slide.x) / TILE % 1, -(at.z + this.slide.y) / TILE % 1);
    this.sun.position.set(at.x + reach * .9, reach * 1.6, at.z + reach * .75);
    this.sun.target.position.set(at.x, 0, at.z);
    if (this.reach !== reach) {
      this.reach = reach;
      Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 5 });
      this.sun.shadow.camera.updateProjectionMatrix();
    }
  }
  resize(w, h) {
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  render() { this.renderer.render(this.scene, this.camera); }
}
