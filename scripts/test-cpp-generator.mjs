import assert from 'node:assert/strict';
import Blockly from 'blockly/core';
import { createCompiler } from '@live-codes/clang-wasm';
import * as standardBlocks from 'blockly/blocks';
import { registerBuiltinMutatorCompatibility } from '../src/builtinMutatorCompatibility.js';
import { createCppGenerator } from '../src/cppGenerator.js';
import { legacyBlockTypes, legacyToolboxCategories } from '../src/legacyBlocks.js';
import { MINIMAL_BUILTIN_TYPES, registerMinimalBuiltinBlocks } from '../src/minimalBuiltinBlocks.js';

Object.assign(Blockly.Blocks, ...Object.values(standardBlocks).map((group) => group?.blocks ?? group));
for (const type of ['text_print', 'text', 'math_number', 'logic_boolean', 'controls_repeat_ext', 'controls_whileUntil', 'controls_for', 'variables_set']) {
  delete Blockly.Blocks[type];
}
registerBuiltinMutatorCompatibility(Blockly);
registerMinimalBuiltinBlocks(Blockly);
const generator = createCppGenerator(Blockly);
const compiler = await createCompiler('cpp', { std: 'gnu++20' });

const visibleLegacyTypes = [...new Set(legacyToolboxCategories.flatMap(([, types]) => types))];
const missingGenerators = visibleLegacyTypes.filter((type) => typeof generator.forBlock[type] !== 'function');
assert.deepEqual(missingGenerators, [], `Missing generators: ${missingGenerators.join(', ')}`);
const mutatorScaffolding = new Set([
  'switch_mutator', 'case_mutator', 'switch_default_mutator', 'if_mutator_container',
  'if_elseif_mutator', 'if_else_mutator', 'string_generic_container', 'string_generic_item',
  'math_generic_container', 'math_generic_item', 'bitwise_generic_container', 'bitwise_generic_item',
]);
for (const type of legacyBlockTypes.filter((candidate) => !mutatorScaffolding.has(candidate))) {
  assert.equal(typeof generator.forBlock[type], 'function', `No generator registered for legacy block ${type}`);
}

function workspaceWithMain() {
  const workspace = new Blockly.Workspace();
  const main = workspace.newBlock('cpp_main');
  return { workspace, main };
}

function connectValue(parent, inputName, child) {
  parent.getInput(inputName).connection.connect(child.outputConnection);
  return child;
}

function connectStatement(parent, inputName, child) {
  parent.getInput(inputName).connection.connect(child.previousConnection);
  return child;
}

function number(workspace, value) {
  const block = workspace.newBlock('math_number');
  block.setFieldValue(String(value), 'NUM');
  return block;
}

function text(workspace, value) {
  const block = workspace.newBlock('text');
  block.setFieldValue(value, 'TEXT');
  return block;
}

function generateEveryVisibleBlock() {
  for (const type of visibleLegacyTypes) {
    const { workspace, main } = workspaceWithMain();
    try {
      const block = workspace.newBlock(type);
      if (block.outputConnection) {
        const print = workspace.newBlock('text_print');
        connectValue(print, 'TEXT', block);
        connectStatement(main, 'BODY', print);
      } else {
        connectStatement(main, 'BODY', block);
      }
      const code = generator.workspaceToCode(workspace);
      assert.ok(code.includes('int main()'), `${type}: workspace generator produced no main program`);
      assert.ok(code.length > 20, `${type}: generated source is unexpectedly empty`);
    } finally {
      workspace.dispose();
    }
  }
  for (const type of MINIMAL_BUILTIN_TYPES) {
    const { workspace, main } = workspaceWithMain();
    try {
      const block = workspace.newBlock(type);
      if (block.outputConnection) {
        const print = workspace.newBlock('text_print');
        connectValue(print, 'TEXT', block);
        connectStatement(main, 'BODY', print);
      } else {
        connectStatement(main, 'BODY', block);
      }
      const code = generator.workspaceToCode(workspace);
      assert.ok(code.includes('int main()'), `${type}: workspace generator produced no main program`);
      assert.ok(code.length > 20, `${type}: generated source is unexpectedly empty`);
    } finally {
      workspace.dispose();
    }
  }
}

async function compileFixture(name, build, expected = []) {
  const { workspace, main } = workspaceWithMain();
  try {
    build(workspace, main);
    const code = generator.workspaceToCode(workspace);
    for (const fragment of expected) assert.ok(code.includes(fragment), `${name}: generated code did not contain ${JSON.stringify(fragment)}\n${code}`);
    const result = await compiler.run(code, '', { fileName: 'generator-fixture.cpp' });
    assert.equal(result.errors.length, 0, `${name}: C++ compile failed\n${result.errors.join('\n')}\nGenerated source:\n${code}`);
    assert.equal(result.exitCode, 0, `${name}: generated program did not run successfully\n${result.output}`);
    console.log(`✓ ${name}`);
  } finally {
    workspace.dispose();
  }
}

await compileFixture('core text, exponent, and repeated assignment', (workspace, main) => {
  const first = workspace.newBlock('variables_set');
  first.setFieldValue('total', 'VAR');
  connectValue(first, 'VALUE', number(workspace, 2));
  const second = workspace.newBlock('variables_set');
  second.setFieldValue('total', 'VAR');
  const power = workspace.newBlock('math_arithmetic');
  power.setFieldValue('POWER', 'OP');
  connectValue(power, 'A', number(workspace, 2));
  connectValue(power, 'B', number(workspace, 3));
  connectValue(second, 'VALUE', power);
  first.nextConnection.connect(second.previousConnection);
  const print = workspace.newBlock('text_print');
  const join = workspace.newBlock('text_join');
  connectValue(join, 'ADD0', text(workspace, 'answer: '));
  connectValue(join, 'ADD1', text(workspace, 'done'));
  connectValue(print, 'TEXT', join);
  second.nextConnection.connect(print.previousConnection);
  connectStatement(main, 'BODY', first);
}, ['std::pow(2, 3)', 'auto total = 2;', 'total = std::pow', 'std::ostringstream stream']);

await compileFixture('core conditions and loops', (workspace, main) => {
  const condition = workspace.newBlock('controls_if');
  connectValue(condition, 'IF0', workspace.newBlock('logic_boolean'));
  const print = workspace.newBlock('text_print');
  connectValue(print, 'TEXT', text(workspace, 'ok'));
  connectStatement(condition, 'DO0', print);
  const repeat = workspace.newBlock('controls_repeat_ext');
  connectValue(repeat, 'TIMES', number(workspace, 2));
  condition.nextConnection.connect(repeat.previousConnection);
  connectStatement(main, 'BODY', condition);
});

await compileFixture('legacy text, input/output, and operations', (workspace, main) => {
  const output = workspace.newBlock('cout_block');
  connectValue(output, 'INPUT', workspace.newBlock('string'));
  const arithmetic = workspace.newBlock('math_calculate');
  arithmetic.setFieldValue('POWER', 'OPERATOR');
  connectValue(arithmetic, 'A', number(workspace, 3));
  connectValue(arithmetic, 'B', number(workspace, 2));
  const secondOutput = workspace.newBlock('cout_block');
  connectValue(secondOutput, 'INPUT', arithmetic);
  output.nextConnection.connect(secondOutput.previousConnection);
  connectStatement(main, 'BODY', output);
});

await compileFixture('legacy conditions and loops', (workspace, main) => {
  const condition = workspace.newBlock('if_block');
  connectValue(condition, 'IF_VALUE', workspace.newBlock('true'));
  const loop = workspace.newBlock('while_block');
  connectValue(loop, 'CONDITION', workspace.newBlock('false'));
  connectStatement(condition, 'IF_DO', loop);
  connectStatement(main, 'BODY', condition);
});

await compileFixture('legacy declarations, STL, and algorithms', (workspace, main) => {
  const vector = workspace.newBlock('define_vector');
  vector.setFieldValue('values', 'name');
  const sort = workspace.newBlock('sort_container');
  sort.setFieldValue('values', 'NAME');
  vector.nextConnection.connect(sort.previousConnection);
  connectStatement(main, 'BODY', vector);
});

await compileFixture('legacy mathematical library and numeric limits', (workspace, main) => {
  const output = workspace.newBlock('cout_block');
  const sqrt = workspace.newBlock('math_sqrt');
  connectValue(sqrt, 'X', number(workspace, 9));
  connectValue(output, 'INPUT', sqrt);
  const limitOutput = workspace.newBlock('cout_block');
  connectValue(limitOutput, 'INPUT', workspace.newBlock('int_max'));
  output.nextConnection.connect(limitOutput.previousConnection);
  connectStatement(main, 'BODY', output);
});

await compileFixture('escaped strings and text joining', (workspace, main) => {
  const print = workspace.newBlock('text_print');
  const join = workspace.newBlock('text_join');
  connectValue(join, 'ADD0', text(workspace, 'quote: "\\ path: C:\\\\temp'));
  connectValue(join, 'ADD1', text(workspace, 'second line\n中文'));
  connectValue(print, 'TEXT', join);
  connectStatement(main, 'BODY', print);
}, ['std::ostringstream stream', 'second line']);

generateEveryVisibleBlock();
console.log(`C++ generator checks passed: generated all ${visibleLegacyTypes.length} visible legacy blocks and ${MINIMAL_BUILTIN_TYPES.size} minimal built-ins; compiled and ran 7 representative fixtures.`);
await compiler.dispose();
