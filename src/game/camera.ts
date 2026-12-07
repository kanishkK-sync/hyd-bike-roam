import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import type { Bike } from './bike';

export class ChaseCamera {
  readonly camera = new PerspectiveCamera(61, 1, 0.15, 2450);
  private readonly target = new Vector3();
  private readonly desired = new Vector3();
  private readonly gaze = new Vector3();
  private readonly velocity = new Vector3();
  private readonly displacement = new Vector3();
  private readonly previousBikePosition = new Vector3();
  private arrivalLift = 0;

  resize(width: number, height: number) {
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  private follow(bike: Bike) {
    const speedFactor = Math.min(bike.speed / 96, 1);
    const distance = 5.3 + 4.7 * speedFactor;
    const east = Math.sin(bike.heading);
    const south = Math.cos(bike.heading);
    this.desired.copy(bike.body.position).addScaledVector(this.displacement.set(east, 0, south), -distance);
    this.desired.y += 2.8 + 2.1 * speedFactor;
    this.target.copy(bike.body.position).addScaledVector(this.displacement, 3.3 + 12 * speedFactor);
    this.target.y += 1.24 + 1.5 * speedFactor + this.arrivalLift;
  }

  reset(bike: Bike, arrivalLift = 0) {
    this.arrivalLift = arrivalLift;
    this.follow(bike);
    this.camera.position.copy(this.desired);
    this.gaze.copy(this.target);
    this.previousBikePosition.copy(bike.body.position);
    this.velocity.set(0, 0, 0);
    this.camera.fov = 61;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.gaze);
  }

  update(bike: Bike, dt: number) {
    if (bike.speed > 1) this.arrivalLift *= Math.exp(-3 * dt);
    // Carry forward the rider's translation; the spring only follows changes to the camera offset.
    const movement = this.displacement.subVectors(bike.body.position, this.previousBikePosition);
    this.camera.position.add(movement);
    this.gaze.add(movement);
    this.previousBikePosition.copy(bike.body.position);
    this.follow(bike);
    const stiffness = 7.6;
    const decay = Math.exp(-stiffness * dt);
    const offset = this.displacement.subVectors(this.camera.position, this.desired);
    this.camera.position.copy(this.desired).addScaledVector(offset, (1 + stiffness * dt) * decay)
      .addScaledVector(this.velocity, dt * decay);
    this.velocity.multiplyScalar((1 - stiffness * dt) * decay).addScaledVector(offset, -(stiffness ** 2) * dt * decay);
    this.gaze.lerp(this.target, 1 - Math.exp(-9 * dt));
    this.camera.lookAt(this.gaze);
    const field = 61 + 15 * Math.min(bike.speed / 96, 1);
    if (Math.abs(field - this.camera.fov) > 0.02) {
      this.camera.fov = MathUtils.damp(this.camera.fov, field, 3.8, dt);
      this.camera.updateProjectionMatrix();
    }
  }
}
