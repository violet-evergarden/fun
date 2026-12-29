export interface Ndc2D {
  x: number;
  y: number;
}

/**
 * Collects raw keyboard / pointer input from the game canvas.
 * Continuous state (held keys, cursor NDC) is read directly; discrete actions
 * (attack, dodge, right click, wheel) are queued and consumed by the systems
 * that own them, so no event is lost when a frame runs zero fixed steps.
 */
export class InputManager {
  readonly ndc: Ndc2D = { x: 0, y: 0 };

  private readonly keys = new Set<string>();
  private readonly surface: HTMLElement;
  private leftHeld = false;
  private middleHeld = false;
  private attackQueued = false;
  private dodgeQueued = false;
  private potionQueued = false;
  private interactQueued = false;
  private cancelQueued = false;
  private inventoryQueued = false;
  private rightClickQueued = false;
  private readonly rightClickNdc: Ndc2D = { x: 0, y: 0 };
  private wheelDelta = 0;
  private middleDragDeltaX = 0;
  private lastPointerX = 0;
  private readonly abort = new AbortController();

  constructor(surface: HTMLElement) {
    this.surface = surface;
    const signal = this.abort.signal;
    window.addEventListener('keydown', this.onKeyDown, { signal });
    window.addEventListener('keyup', this.onKeyUp, { signal });
    window.addEventListener('blur', this.onBlur, { signal });
    window.addEventListener('pointermove', this.onPointerMove, { signal });
    window.addEventListener('pointerup', this.onPointerUp, { signal });
    window.addEventListener('wheel', this.onWheel, { passive: false, signal });
    surface.addEventListener('pointerdown', this.onPointerDown, { signal });
    surface.addEventListener('contextmenu', this.onContextMenu, { signal });
  }

  private updateNdc(clientX: number, clientY: number): void {
    const rect = this.surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -(((clientY - rect.top) / rect.height) * 2 - 1);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
      return;
    this.keys.add(event.code);
    if (event.code === 'Space') {
      if (!event.repeat) this.dodgeQueued = true;
      event.preventDefault();
    } else if (event.code === 'KeyQ' && !event.repeat) {
      this.potionQueued = true;
    } else if (event.code === 'KeyE' && !event.repeat) {
      this.interactQueued = true;
    } else if (event.code === 'Escape' && !event.repeat) {
      this.cancelQueued = true;
    } else if (event.code === 'KeyI' && !event.repeat) {
      this.inventoryQueued = true;
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.leftHeld = false;
    this.middleHeld = false;
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    this.updateNdc(event.clientX, event.clientY);
    if (this.middleHeld) {
      const dx = event.movementX || event.clientX - this.lastPointerX;
      this.middleDragDeltaX += dx;
    }
    this.lastPointerX = event.clientX;
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    this.updateNdc(event.clientX, event.clientY);
    this.lastPointerX = event.clientX;
    if (event.button === 0) {
      this.leftHeld = true;
      this.attackQueued = true;
    } else if (event.button === 2) {
      this.rightClickQueued = true;
      this.rightClickNdc.x = this.ndc.x;
      this.rightClickNdc.y = this.ndc.y;
    } else if (event.button === 1) {
      this.middleHeld = true;
      event.preventDefault();
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.button === 0) this.leftHeld = false;
    if (event.button === 1) this.middleHeld = false;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    this.wheelDelta += event.deltaY * scale;
  };

  private readonly onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** x = D - A, y = W - S (un-normalised, camera space). */
  getMoveVector(out: Ndc2D): boolean {
    const x =
      (this.isDown('KeyD') || this.isDown('ArrowRight') ? 1 : 0) -
      (this.isDown('KeyA') || this.isDown('ArrowLeft') ? 1 : 0);
    const y =
      (this.isDown('KeyW') || this.isDown('ArrowUp') ? 1 : 0) -
      (this.isDown('KeyS') || this.isDown('ArrowDown') ? 1 : 0);
    out.x = x;
    out.y = y;
    return x !== 0 || y !== 0;
  }

  isAttackHeld(): boolean {
    return this.leftHeld;
  }

  consumeAttack(): boolean {
    const queued = this.attackQueued;
    this.attackQueued = false;
    return queued;
  }

  consumeDodge(): boolean {
    const queued = this.dodgeQueued;
    this.dodgeQueued = false;
    return queued;
  }

  consumePotion(): boolean {
    const queued = this.potionQueued;
    this.potionQueued = false;
    return queued;
  }

  consumeInteract(): boolean {
    const queued = this.interactQueued;
    this.interactQueued = false;
    return queued;
  }

  consumeCancel(): boolean {
    const queued = this.cancelQueued;
    this.cancelQueued = false;
    return queued;
  }

  consumeInventory(): boolean {
    const queued = this.inventoryQueued;
    this.inventoryQueued = false;
    return queued;
  }

  consumeRightClick(out: Ndc2D): boolean {
    if (!this.rightClickQueued) return false;
    this.rightClickQueued = false;
    out.x = this.rightClickNdc.x;
    out.y = this.rightClickNdc.y;
    return true;
  }

  consumeWheelDelta(): number {
    const value = this.wheelDelta;
    this.wheelDelta = 0;
    return value;
  }

  consumeMiddleDrag(): number {
    const value = this.middleDragDeltaX;
    this.middleDragDeltaX = 0;
    return value;
  }

  /** Keyboard camera rotation: Z/C, in [-1, 1] (Q is reserved for the potion). */
  getRotateAxis(): number {
    const left = this.isDown('KeyZ') ? 1 : 0;
    const right = this.isDown('KeyC') ? 1 : 0;
    return right - left;
  }

  dispose(): void {
    this.abort.abort();
    this.keys.clear();
  }
}
