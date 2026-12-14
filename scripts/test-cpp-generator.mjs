import assert from 'node:assert/strict';
import Blockly from 'blockly/core';
import { createCompiler } from '@live-codes/clang-wasm';
import * as standardBlocks from 'blockly/blocks';
import { registerBuiltinMutatorCompatibility } from '../src/builtinMutatorCompatibility.js';
import { createCppGenerator } from '../src/cppGenerator.js';
import { legacyBlockTypes, legacyToolboxCategories } from '../src/legacyBlocks.js';
import { MINIMAL_BUILTIN_TYPES, registerMinimalBuiltinBlocks } from '../src/minimalBuiltinBlocks.js';
import { registerNamedAccessBlocks, registerNamedContainerBlocks, registerNamedContainerDeclaration } from '../src/namedBlocks.js';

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
Blockly.Blocks.cpp_test_identifier = {
  init() { this.appendDummyInput().appendField(new Blockly.FieldTextInput('fixtureValue'), 'NAME'); this.setOutput(true); },
};
Blockly.Blocks.cpp_test_setup_statement = {
  init() { this.appendDummyInput().appendField(new Blockly.FieldTextInput(''), 'CODE'); this.setPreviousStatement(true); this.setNextStatement(true); },
};
Blockly.Blocks.cpp_test_array_initializer = {
  init() { this.appendValueInput('VALUE'); this.setPreviousStatement(true); this.setNextStatement(true); },
};
generator.forBlock.cpp_test_dependent_type = () => ['std::vector<int>::value_type', generator.ORDER_ATOMIC];
generator.forBlock.cpp_test_type_alias = (block) => `using FixtureBlockType = ${generator.valueToCode(block, 'TYPE', generator.ORDER_NONE)};\n`;
generator.forBlock.cpp_test_expression_statement = (block) => `(void)(${generator.valueToCode(block, 'VALUE', generator.ORDER_NONE)});\n`;
generator.forBlock.cpp_test_identifier = (block) => [block.getFieldValue('NAME'), generator.ORDER_ATOMIC];
generator.forBlock.cpp_test_setup_statement = (block) => `${block.getFieldValue('CODE')}\n`;
generator.forBlock.cpp_test_array_initializer = (block) => `std::vector<int> fixtureArrayContent = ${generator.valueToCode(block, 'VALUE', generator.ORDER_NONE)};\n`;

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

async function compileNamedBlocksIndividually() {
  const accessTypes = [
    ...registerNamedAccessBlocks('fixtureVar', 'VAR', generator, Blockly),
    ...registerNamedAccessBlocks('fixturePointer', 'PTR', generator, Blockly),
    ...registerNamedAccessBlocks('fixtureReference', 'REF', generator, Blockly),
  ];
  const families = ['Array','Vector','Deque','Set','Unordered_set','Multiset','Flat_set','Map','Unordered_map','Multimap','Pair','Stack','Queue','Priority_Queue','Bitset'];
  const containerCases = [];
  for (const family of families) {
    if (family !== 'Array') {
      const declarationType = registerNamedContainerDeclaration('fixtureContainer', family, generator, Blockly);
      registerNamedContainerDeclaration('fixtureOther', family, generator, Blockly);
      const blocks = registerNamedContainerBlocks('fixtureContainer', family, generator, Blockly);
      containerCases.push({ family, declarationType, blocks: blocks.map((item) => item.type) });
    } else {
      containerCases.push({ family, declarationType: null, blocks: registerNamedContainerBlocks('fixtureArray', family, generator, Blockly).map((item) => item.type) });
    }
  }

  const setupForFamily = (family) => ({
    Vector: 'fixtureContainer.push_back(1);',
    Deque: 'fixtureContainer.push_back(1);',
    Set: 'fixtureContainer.insert(1);',
    Unordered_set: 'fixtureContainer.insert(1);',
    Multiset: 'fixtureContainer.insert(1);',
    Flat_set: 'fixtureContainer.insert(1);',
    Map: 'fixtureContainer.insert({1, 1});',
    Unordered_map: 'fixtureContainer.insert({1, 1});',
    Multimap: 'fixtureContainer.insert({1, 1});',
    Stack: 'fixtureContainer.push(1);',
    Queue: 'fixtureContainer.push(1);',
    Priority_Queue: 'fixtureContainer.push(1);',
    default: '',
  }[family] || '');
  const inputValue = (workspace, family, operation, inputName) => {
    if (operation === 'erase') return number(workspace, 0);
    if (['swap','merge','push_range','prepend_range','insert_range','assign_range'].includes(operation)) {
      const other = workspace.newBlock('cpp_test_identifier');
      other.setFieldValue(family === 'Array' ? 'fixtureArray' : 'fixtureOther', 'NAME');
      return other;
    }
    if (family === 'PTR' && inputName === 'VALUE') {
      const address = workspace.newBlock('cpp_test_identifier');
      address.setFieldValue('&fixtureVar', 'NAME');
      return address;
    }
    if (family === 'Array' && operation === 'array_content') return number(workspace, 1);
    if (family === 'Pair' && operation === 'make_Pair') return number(workspace, 1);
    if (['Map','Unordered_map','Multimap'].includes(family) && operation === 'insert') {
      const pair = workspace.newBlock('cpp_test_identifier');
      pair.setFieldValue('std::pair<int, int>{1, 2}', 'NAME');
      return pair;
    }
    return number(workspace, 1);
  };
  const sourcePrefix = '#include <bits/stdc++.h>\nint fixtureVar = 1;\nint fixtureValue = 1;\nint* fixturePointer = &fixtureVar;\nint& fixtureReference = fixtureVar;\nint fixtureArray[4] = {1,2,3,4};\n';
  let compiled = 0;

  for (const type of accessTypes) {
    const workspace = new Blockly.Workspace();
    const main = workspace.newBlock('cpp_main');
    const block = workspace.newBlock(type);
    const isPointer = type.includes('_PTR_');
    if (type.startsWith('named_set_')) {
      const child = inputValue(workspace, isPointer ? 'PTR' : 'VAR', 'set', 'VALUE');
      block.getInput('VALUE').connection.connect(child.outputConnection);
      connectStatement(main, 'BODY', block);
    } else if (block.outputConnection) {
      const expression = workspace.newBlock('cpp_test_expression_statement');
      connectValue(expression, 'VALUE', block);
      connectStatement(main, 'BODY', expression);
    } else connectStatement(main, 'BODY', block);
    const source = `${sourcePrefix}${generator.workspaceToCode(workspace)}`;
    const result = await compiler.run(source, '', { fileName: `named-${type}.cpp` });
    assert.equal(result.errors.length, 0, `${type}: ${result.errors.join('\n')}\n${source}`);
    assert.equal(result.exitCode, 0, `${type}: ${result.output}`);
    compiled += 1;
    if (compiled % 10 === 0) console.log(`  compiled ${compiled} dynamically named block fixtures`);
    workspace.dispose();
  }

  for (const { family, declarationType, blocks } of containerCases) {
    for (const type of [declarationType, ...blocks].filter(Boolean)) {
      const workspace = new Blockly.Workspace();
      const main = workspace.newBlock('cpp_main');
      const declaration = declarationType ? workspace.newBlock(declarationType) : null;
      const isDeclaration = type === declarationType;
      let target = isDeclaration ? declaration : workspace.newBlock(type);
      let tail = target;
      if (declaration && !isDeclaration) {
        connectStatement(main, 'BODY', declaration);
        tail = declaration;
        if (['swap','merge','push_range','prepend_range','insert_range','assign_range'].some((operation) => type.endsWith(`_${operation}`))) {
          const otherDeclaration = workspace.newBlock(registerNamedContainerDeclaration('fixtureOther', family, generator, Blockly));
          tail.nextConnection.connect(otherDeclaration.previousConnection);
          tail = otherDeclaration;
        }
        const setup = setupForFamily(family);
        if (setup) {
          const setupBlock = workspace.newBlock('cpp_test_setup_statement');
          setupBlock.setFieldValue(setup, 'CODE');
          tail.nextConnection.connect(setupBlock.previousConnection);
          tail = setupBlock;
        }
      }
      if (!isDeclaration && target.inputList) {
        const operation = ['array_name','array_content','operate[]','push_back','emplace_back','push_range','pop_back','insert_range','erase','swap','assign','assign_range','resize','capacity','reserve','front','back','clear','size','empty','max_size','iter','push_front','emplace_front','prepend_range','pop_front','push','emplace','pop','top','first','second','make_Pair','set','count','test','true','insert','extract','merge','find','find_index','make_Map'].find((candidate) => type.endsWith(`_${candidate}`));
        for (const input of target.inputList.filter((candidate) => candidate.type === Blockly.inputs.inputTypes.VALUE)) {
          const child = inputValue(workspace, family, operation, input.name);
          if (child) connectValue(target, input.name, child);
        }
      }
      if (family === 'Array' && !isDeclaration && type.endsWith('_array_content')) {
        const initializer = workspace.newBlock('cpp_test_array_initializer');
        connectValue(initializer, 'VALUE', target);
        if (tail === target) connectStatement(main, 'BODY', initializer);
        else tail.nextConnection.connect(initializer.previousConnection);
      } else if (!isDeclaration && target.outputConnection) {
        const expression = workspace.newBlock('cpp_test_expression_statement');
        connectValue(expression, 'VALUE', target);
        if (tail === target) connectStatement(main, 'BODY', expression);
        else tail.nextConnection.connect(expression.previousConnection);
      } else if (!isDeclaration) {
        if (tail === target) connectStatement(main, 'BODY', target);
        else tail.nextConnection.connect(target.previousConnection);
      } else connectStatement(main, 'BODY', target);
      const source = `${sourcePrefix}${generator.workspaceToCode(workspace)}`;
      const result = await compiler.run(source, '', { fileName: `named-${type || 'array'}.cpp` });
      assert.equal(result.errors.length, 0, `${family}/${type}: ${result.errors.join('\n')}\n${source}`);
      assert.equal(result.exitCode, 0, `${family}/${type}: ${result.output}`);
      compiled += 1;
      if (compiled % 10 === 0) console.log(`  compiled ${compiled} dynamically named block fixtures`);
      workspace.dispose();
    }
  }
  console.log(`✓ individually compiled and ran ${compiled} user-named variable, array, and container blocks`);
  return compiled;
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

if (!process.argv.includes('--named-only')) {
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
}
await compileNamedBlocksIndividually();
console.log(`C++ generator checks passed: generated all ${visibleLegacyTypes.length} visible legacy blocks and ${MINIMAL_BUILTIN_TYPES.size} minimal built-ins; compiled 7 representative fixtures plus every fixed and user-named block type individually.`);
await compiler.dispose();
