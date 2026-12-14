import assert from 'node:assert/strict';
import Blockly from 'blockly/core';
import { createCompiler } from '@live-codes/clang-wasm';
import * as standardBlocks from 'blockly/blocks';
import { registerBuiltinMutatorCompatibility } from '../src/builtinMutatorCompatibility.js';
import { createCppGenerator } from '../src/cppGenerator.js';
import { legacyBlockTypes, legacyToolboxCategories } from '../src/legacyBlocks.js';
import { MINIMAL_BUILTIN_TYPES, registerMinimalBuiltinBlocks } from '../src/minimalBuiltinBlocks.js';

Blockly.setLocale(await import('blockly/msg/zh-hant'));
Object.assign(Blockly.Blocks, ...Object.values(standardBlocks).map((group) => group?.blocks ?? group));
for (const type of ['text_print', 'text', 'math_number', 'logic_boolean', 'controls_repeat_ext', 'controls_whileUntil', 'controls_for', 'variables_set']) {
  delete Blockly.Blocks[type];
}
registerBuiltinMutatorCompatibility(Blockly);
registerMinimalBuiltinBlocks(Blockly);
const generator = createCppGenerator(Blockly);
const compiler = await createCompiler('cpp', { std: 'gnu++20' });

Blockly.Blocks.cpp_test_dependent_type = {
  init() { this.setOutput(true, 'Type'); },
};
Blockly.Blocks.cpp_test_type_alias = {
  init() { this.appendValueInput('TYPE'); this.setPreviousStatement(true); this.setNextStatement(true); },
};
Blockly.Blocks.cpp_test_expression_statement = {
  init() { this.appendValueInput('VALUE'); this.setPreviousStatement(true); this.setNextStatement(true); },
};
generator.forBlock.cpp_test_dependent_type = () => ['std::vector<int>::value_type', generator.ORDER_ATOMIC];
generator.forBlock.cpp_test_type_alias = (block) => `using FixtureBlockType = ${generator.valueToCode(block, 'TYPE', generator.ORDER_NONE)};\n`;
generator.forBlock.cpp_test_expression_statement = (block) => `(void)(${generator.valueToCode(block, 'VALUE', generator.ORDER_NONE)});\n`;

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

function variableGet(workspace, name) {
  const variableMap = workspace.getVariableMap();
  const model = variableMap.getVariable(name) || variableMap.createVariable(name);
  const block = workspace.newBlock('variables_get');
  block.setFieldValue(model.getId(), 'VAR');
  return block;
}

function singleBlockInput(workspace, parent, input) {
  const name = input.name;
  if (parent.type === 'define_template' && name === 'var') return null;
  if (parent.type === 'define_using' && name === 'var') return null;
  if (name === 'var' && parent.type === 'define_typename') return workspace.newBlock('cpp_test_dependent_type');
  if (['FUNCTION'].includes(name)) return variableGet(workspace, 'fixtureFunction');
  if (name === 'ARGUMENT') return workspace.newBlock('placeholder');
  if (['container', 'CONTAINER'].includes(name)) return variableGet(workspace, 'fixtureContainer');
  if (parent.type === 'for_range_block' && name === 'VAR') return variableGet(workspace, 'fixtureItem');
  if (parent.type === 'for_block' && name === 'init') return variableGet(workspace, 'fixtureValue');
  if (['var_cal', 'var_calculate'].includes(parent.type) && name === 'A') return variableGet(workspace, 'fixtureValue');
  if (parent.type === 'for_block' && name === 'condition') return workspace.newBlock('false');
  if (parent.type === 'for_block' && name === 'iter') return number(workspace, 1);
  if (['IF_VALUE', 'CONDITION', 'BOOL', 'IF0', 'SWITCH_BOOL'].includes(name)) return workspace.newBlock('false');
  if (name === 'VARIABLES') return variableGet(workspace, 'fixtureInput');
  if (['sstream_<<', 'sstream_>>'].includes(parent.type) && name === 'var2') return variableGet(workspace, 'fixtureValue');
  if (name === 'VALUE' && parent.type === 'define_reference') return variableGet(workspace, 'fixtureValue');
  if (['string_cin', 'string_cout'].includes(parent.type) && name === 'ADD0') return variableGet(workspace, 'ss');
  if (['string_cin', 'string_cout'].includes(parent.type) && name === 'ADD1') return variableGet(workspace, 'fixtureString');
  if (['strings'].includes(name)) return workspace.newBlock('char');
  if (['container', 'VAR'].includes(name)) return variableGet(workspace, name === 'VAR' ? 'fixtureItem' : 'fixtureContainer');
  if (['start', 'end'].includes(name) && ['sort', 'max', 'min', 'find', 'binary_search', 'lower_bound', 'upper_bound', 'reverse'].includes(parent.type)) return null;
  if (name === 'VALUE' && parent.type === 'text_join') return text(workspace, 'joined');
  const checks = input.connection.getCheck() || [];
  if (checks.includes('Boolean')) return workspace.newBlock('false');
  if (checks.includes('String')) return text(workspace, 'fixture text');
  if (checks.includes('Char')) return workspace.newBlock('char');
  if (checks.includes('TYPE')) return workspace.newBlock('data_type');
  if (parent.type.startsWith('string_') && name.startsWith('ADD')) return workspace.newBlock('string');
  if (name === 'sstream_content') return workspace.newBlock('string');
  if (name === 'condition' || name === 'BOOL') return workspace.newBlock('false');
  if (name === 'container' || name === 'VAR') return variableGet(workspace, 'fixtureItem');
  if (name === 'value' && ['sort', 'max', 'min', 'find', 'binary_search', 'lower_bound', 'upper_bound'].includes(parent.type)) return number(workspace, 1);
  if (parent.type === 'text_print' || name === 'TEXT') return text(workspace, 'fixture text');
  return number(workspace, 1);
}

async function compileEveryBlockIndividually() {
  const legacyTypes = [...new Set(legacyBlockTypes.filter((type) => !mutatorScaffolding.has(type)))];
  const coreTypes = [
    ...MINIMAL_BUILTIN_TYPES,
    'logic_compare', 'logic_operation', 'logic_negate', 'math_arithmetic', 'math_modulo',
    'variables_get', 'controls_if', 'text_join', 'text_length', 'cpp_include', 'cpp_cin',
  ];
  const types = [...new Set([...legacyTypes, ...coreTypes])];
  const failures = [];

  for (const type of types) {
    const { workspace, main } = workspaceWithMain();
    try {
      const prelude = workspace.newBlock('def_var');
      prelude.setFieldValue('fixtureLocal', 'var_name');
      prelude.setFieldValue('int', 'TYPE');
      connectValue(prelude, 'value', number(workspace, 1));
      const target = workspace.newBlock(type);
      if (type === 'variables_get') {
        const variableMap = workspace.getVariableMap();
        const variable = variableMap.getVariable('fixtureValue') || variableMap.createVariable('fixtureValue');
        target.setFieldValue(variable.getId(), 'VAR');
      }
      for (const input of target.inputList.filter((candidate) => candidate.type === Blockly.inputs.inputTypes.VALUE)) {
        const child = singleBlockInput(workspace, target, input);
        if (child) connectValue(target, input.name, child);
      }
      for (const row of target.inputList.flatMap((candidate) => candidate.fieldRow)) {
        if (!row.name) continue;
        const overrides = {
          NAME: ['sort', 'max', 'min', 'find', 'binary_search', 'lower_bound', 'upper_bound', 'reverse', 'sort_container'].includes(type) ? 'fixtureContainer' : 'fixtureBlockName',
          name: ['sort', 'max', 'min', 'find', 'binary_search', 'lower_bound', 'upper_bound', 'reverse'].includes(type) ? 'fixtureContainer' : 'fixtureBlockName',
          var_name: type === 'delete_block' ? 'fixturePointer' : 'fixtureBlockName',
          sstream_name: 'fixtureLocalStream',
          func_name: '1',
          change_var: 'int',
          VAR: type === 'cpp_cin' ? 'fixtureInput' : type === 'controls_for' ? 'fixtureIndex' : type === 'variables_set' ? 'fixtureAssigned' : 'fixtureLocal',
        };
        if (overrides[row.name] !== undefined && row.name !== 'TYPE' && row.name !== 'TYPE1' && row.name !== 'TYPE2' && !(type === 'variables_get' && row.name === 'VAR')) {
          try { target.setFieldValue(overrides[row.name], row.name); } catch {}
        }
      }
      if (type === 'return_block' && target.getInputTargetBlock('RETURN_VALUE')?.type === 'math_number') {
        target.getInputTargetBlock('RETURN_VALUE').setFieldValue('0', 'NUM');
      }
      if (type === 'cpp_include') {
        connectStatement(main, 'LIBS', target);
      } else if (target.outputConnection && ['data_type', 'void', 'define_typename'].includes(type)) {
        const alias = workspace.newBlock('cpp_test_type_alias');
        connectValue(alias, 'TYPE', target);
        connectStatement(main, 'BODY', prelude);
        prelude.nextConnection.connect(alias.previousConnection);
      } else if (target.outputConnection) {
        const statement = workspace.newBlock('cpp_test_expression_statement');
        connectValue(statement, 'VALUE', target);
        connectStatement(main, 'BODY', prelude);
        prelude.nextConnection.connect(statement.previousConnection);
      } else if (type === 'break_block' || type === 'continue_block') {
        const loop = workspace.newBlock('controls_repeat_ext');
        connectValue(loop, 'TIMES', number(workspace, 0));
        connectStatement(loop, 'DO', target);
        connectStatement(main, 'BODY', prelude);
        prelude.nextConnection.connect(loop.previousConnection);
      } else if (type === 'define_template') {
        const templateFunction = workspace.newBlock('define_function');
        templateFunction.setFieldValue('fixtureTemplateFunction', 'name');
        connectStatement(main, 'BODY', prelude);
        prelude.nextConnection.connect(target.previousConnection);
        target.nextConnection.connect(templateFunction.previousConnection);
      } else {
        connectStatement(main, 'BODY', prelude);
        prelude.nextConnection.connect(target.previousConnection);
      }

      const generated = generator.workspaceToCode(workspace);
      const source = `#include <bits/stdc++.h>\nint fixtureValue = 1;\nint fixtureInput = 0;\nint fixtureItem = 1;\nint value = 1;\nstd::string fixtureString;\nint* fixturePointer = new int(1);\nstd::vector<int> fixtureContainer{1};\nstd::stringstream ss;\nint fixtureFunction(int value) { return value; }\n${generated}`;
      const result = await compiler.run(source, '', { fileName: `block-${type}.cpp` });
      if (result.errors.length || result.exitCode !== 0) {
        failures.push(`${type}: ${result.errors.join('\n') || `exit ${result.exitCode}: ${result.output}`}\n${generated}`);
      }
      if (types.indexOf(type) % 10 === 9) console.log(`  compiled ${types.indexOf(type) + 1}/${types.length} individual block fixtures`);
    } catch (error) {
      failures.push(`${type}: ${error?.stack || error}`);
    } finally {
      workspace.dispose();
    }
  }
  assert.deepEqual(failures, [], `Individual block compile failures:\n\n${failures.join('\n\n')}`);
  console.log(`✓ individually compiled and ran ${types.length} block types`);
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
await compileEveryBlockIndividually();
console.log(`C++ generator checks passed: generated all ${visibleLegacyTypes.length} visible legacy blocks and ${MINIMAL_BUILTIN_TYPES.size} minimal built-ins; compiled and ran 7 representative fixtures plus each block type individually.`);
await compiler.dispose();
