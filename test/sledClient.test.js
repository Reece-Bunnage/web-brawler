import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SLED } from '../shared/sled.js';

// Exercise the actual client controller with a lightweight DOM/canvas surface.
// This checks workflow wiring and render paths; it does not replace visual playtesting.
const context = new Proxy({}, { get: (_, key) => key === 'createLinearGradient'
  ? () => ({ addColorStop() {} }) : () => {}, set: () => true });
class Element extends EventTarget {
  constructor() {
    super(); this.children = []; this.style = {}; this.value = ''; this.hidden = false;
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute() {}
  getContext() { return context; }
  getBoundingClientRect() { return { width: 1280, height: 720, left: 0, top: 0 }; }
  setPointerCapture() {}
  remove() {}
}
globalThis.document = new EventTarget();
document.body = new Element(); document.createElement = () => new Element();
document.createTextNode = text => ({ textContent: text });
globalThis.window = new EventTarget(); window.devicePixelRatio = 1;
globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = () => {};
const source = (await readFile(new URL('../client/js/sledClient.js', import.meta.url), 'utf8'))
  .replaceAll("from '/shared/", `from '${new URL('../shared/', import.meta.url).href}`);
const { SledClient } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const events = [];
const client = new SledClient({ audio: { addEvent: e => events.push(e) }, onExit() {}, onEnd() {} });
const click = button => { assert.ok(!button.disabled); button.onclick(); };
client.start(); client.draw();
assert.deepEqual(client.track, []);
assert.ok(client.testButton.disabled && client.submitButton.disabled);
client.changeTrack([
  [[130, 320], [220, 320], [480, 470], [600, 480], [760, 400]],
  [[920, 660], [1400, 740], [2000, 740], [2600, 650], [3300, 650]],
]);
click(client.testButton);
for (let i = 0; i < 300; i++) {
  client.local.step(); client.accept(client.local.view(client.id));
}
client.draw();
assert.ok(!client.submitButton.disabled, 'a successful practice landing enables Submit');
assert.equal(events.length, 2, 'landing sounds fire once for each banked jump, not once per frame');
client.nameInput.value = 'Paper Mountains'; click(client.submitButton); client.draw();
assert.ok(client.state.submitted && client.submitButton.disabled);
assert.match(client.submissionCaption.textContent, /exact layout/);
assert.ok(!client.editing(), 'submitted geometry cannot be drawn over');
click(client.editButton); client.draw();
assert.ok(client.editing() && client.submitButton.disabled);
assert.ok(!client.state.submitted && !client.state.qualified);
click(client.testButton);
for (let i = 0; i < 300; i++) client.local.step();
client.accept(client.local.view(client.id)); click(client.submitButton);
click(client.tourButton); client.local.step(); client.accept(client.local.view(client.id)); client.draw();
assert.ok(!client.intro.hidden);
assert.equal(client.introTitle.textContent, 'Paper Mountains');
for (let i = 0; i < SLED.preview; i++) client.local.step();
client.accept(client.local.view(client.id)); client.draw();
assert.ok(client.intro.hidden && !client.restartButton.hidden);
assert.match(client.score.textContent, /Attempt 1\/2/);
click(client.restartButton); client.draw();
assert.equal(client.state.players[0].attempt, 2);
client.stop();
console.log('Sketch Sled client: blank editor, Test/Submit/Edit, thumbnail state, landing feedback, introductions and two-attempt controls passed.');
