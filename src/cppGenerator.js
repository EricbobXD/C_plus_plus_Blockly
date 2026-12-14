import { registerLegacyBlocks } from './legacyBlocks.js';

export function createCppGenerator(Blockly) {
  const safeIdentifier = (value) => String(value || '').replace(/\W/g, '_') || 'value';
  Blockly.defineBlocksWithJsonArray([
  {
    type: 'cpp_include',
    message0: '引入標頭檔 %1',
    args0: [{ type: 'field_dropdown', name: 'LIB', options: [['iostream', 'iostream'], ['bits/stdc++.h', 'bits/stdc++.h'], ['string', 'string'], ['vector', 'vector'], ['cmath', 'cmath']] }],
    previousStatement: null,
    nextStatement: null,
    colour: 260,
    tooltip: '引入 C++ 標準函式庫',
  },
  {
    type: 'cpp_cin',
    message0: '讀取輸入到變數 %1',
    args0: [{ type: 'field_input', name: 'VAR', text: 'value' }],
    previousStatement: null,
    nextStatement: null,
    style: 'text_blocks',
    tooltip: '從使用者讀取資料；變數名稱只能包含英文字母、數字與底線，且不可用數字開頭。',
  },
  {
    type: 'cpp_main',
    message0: '函式庫',
    message1: '%1',
    args1: [{ type: 'input_statement', name: 'LIBS', check: 'LIBRARY' }],
    message2: '主程式　int main()',
    message3: '%1',
    args3: [{ type: 'input_statement', name: 'BODY', check: 'STATEMENT' }],
    colour: 210,
    tooltip: '固定程式框架：上方放函式庫，下方放主程式方塊',
  },
]);

let cpp = new Blockly.Generator('C++');
cpp.ORDER_ATOMIC = 0;
cpp.ORDER_NONE = 99;
const variableFieldName = (block) => safeIdentifier(block.getField('VAR')?.getText() || block.getFieldValue('VAR') || 'value');
cpp.scrub_ = (block, code) => {
  const next = block.nextConnection?.targetBlock();
  return code + (next ? cpp.blockToCode(next) : '');
};
cpp.forBlock.text_print = (block) => `std::cout << ${cpp.valueToCode(block, 'TEXT', cpp.ORDER_NONE)} << std::endl;\n`;
cpp.forBlock.cpp_include = (block) => `#include <${block.getFieldValue('LIB')}>\n`;
cpp.forBlock.cpp_cin = (block) => `std::cin >> ${safeIdentifier(block.getFieldValue('VAR'))};\n`;
cpp.forBlock.cpp_main = (block) => {
  let libraries = cpp.statementToCode(block, 'LIBS').replace(/^  /gm, '');
  const allBlocks = block.workspace.getAllBlocks(false);
  const definitionTypes = new Set(['define_template', 'define_function', 'define_function_void', 'define_operator', 'define_struct', 'define_class', 'define_namespace']);
  const definitions = [];
  for (let current = block.getInputTargetBlock('BODY'); current; current = current.getNextBlock()) {
    if (!definitionTypes.has(current.type)) continue;
    const generator = cpp.forBlock[current.type];
    const generated = generator?.(current, cpp);
    if (typeof generated === 'string') definitions.push(generated);
    else if (Array.isArray(generated)) definitions.push(generated[0]);
  }
  const inputVariables = [...new Set(allBlocks.filter((child) => child.type === 'cpp_cin').map((child) => safeIdentifier(child.getFieldValue('VAR'))))];
  const requiredHeaders = new Map([
    ['<iostream>', ['text_print','cpp_cin','cin_block','cout_block','boost_ios_sync','boost_cin_cout_tie','cin.eof']],
    ['<cmath>', ['math_arithmetic','math_calculate','math_sqrt','math_abs','math_sine','math_cosine','math_tangent','math_ceil','math_floor']],
    ['<cstdlib>', ['math_random','new_block']], ['<algorithm>', ['sort','max','min','find','binary_search','lower_bound','upper_bound','reverse','sort_container']],
    ['<functional>', ['bind','placeholder']],
    ['<climits>', ['char_bit','schar_min','schar_max','uchar_min','uchar_max','char_min','char_max','int_min','int_max','uint_max','llong_min','llong_max','ullong_max','mb_len_max']],
    ['<iomanip>', ['setbase','setprecision','setw','setfill']], ['<sstream>', ['define_sstream','sstream_<<','sstream_>>','text_join','string_generic','string_plus']],
    ['<vector>', ['define_vector']], ['<set>', ['define_set']], ['<map>', ['define_map']], ['<utility>', ['define_pair']],
    ['<stack>', ['define_stack']], ['<queue>', ['define_queue','define_priority_queue']], ['<deque>', ['define_deque']], ['<bitset>', ['define_bitset']],
  ]);
  const dynamicHeaderPrefixes = {
    '<vector>': ['named_define_Vector_'], '<deque>': ['named_define_Deque_'], '<set>': ['named_define_Set_', 'named_define_Multiset_', 'named_define_Flat_set_'], '<unordered_set>': ['named_define_Unordered_set_'],
    '<map>': ['named_define_Map_', 'named_define_Multimap_'], '<unordered_map>': ['named_define_Unordered_map_'], '<utility>': ['named_define_Pair_'],
    '<stack>': ['named_define_Stack_'], '<queue>': ['named_define_Queue_', 'named_define_Priority_Queue_'], '<bitset>': ['named_define_Bitset_'],
  };
  for (const [header, types] of requiredHeaders) if (allBlocks.some((child) => types.includes(child.type) || dynamicHeaderPrefixes[header]?.some((prefix) => child.type.startsWith(prefix))) && !libraries.includes(`#include ${header}`)) libraries = `#include ${header}\n${libraries}`;
  if (allBlocks.some((child) => child.type.endsWith('_iter') || child.type.includes('_find_index')) && !libraries.includes('#include <iterator>')) libraries = `#include <iterator>\n${libraries}`;
  const needsString = inputVariables.length > 0 || allBlocks.some((child) => ['tab', 'text_join', 'text_length'].includes(child.type));
  if (needsString && !libraries.includes('#include <string>')) libraries = `#include <string>\n${libraries}`;
  const savedDefinitionGenerators = new Map([...definitionTypes].map((type) => [type, cpp.forBlock[type]]));
  for (const type of definitionTypes) if (cpp.forBlock[type]) cpp.forBlock[type] = () => '';
  let statements;
  const previousVariableDeclarations = cpp.variableDeclarations;
  cpp.variableDeclarations = new Set();
  try { statements = cpp.statementToCode(block, 'BODY'); }
  finally {
    cpp.variableDeclarations = previousVariableDeclarations;
    for (const [type, generator] of savedDefinitionGenerators) cpp.forBlock[type] = generator;
  }
  const declarations = inputVariables.map((variable) => `  std::string ${variable};\n`).join('');
  return `${libraries}${libraries ? '\n' : ''}${definitions.join('\n')}${definitions.length ? '\n\n' : ''}int main() {\n${declarations}${statements}  return 0;\n}\n`;
};
cpp.forBlock.text = (block) => [JSON.stringify(block.getFieldValue('TEXT')), cpp.ORDER_ATOMIC];
cpp.forBlock.math_number = (block) => [block.getFieldValue('NUM'), cpp.ORDER_ATOMIC];
cpp.forBlock.logic_boolean = (block) => [block.getFieldValue('BOOL') === 'TRUE' ? 'true' : 'false', cpp.ORDER_ATOMIC];
cpp.forBlock.logic_compare = (block) => {
  const operators = { EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' };
  return [`${cpp.valueToCode(block, 'A', cpp.ORDER_NONE)} ${operators[block.getFieldValue('OP')]} ${cpp.valueToCode(block, 'B', cpp.ORDER_NONE)}`, 5];
};
cpp.forBlock.logic_operation = (block) => [
  `${cpp.valueToCode(block, 'A', cpp.ORDER_NONE)} ${block.getFieldValue('OP') === 'AND' ? '&&' : '||'} ${cpp.valueToCode(block, 'B', cpp.ORDER_NONE)}`,
  4,
];
cpp.forBlock.logic_negate = (block) => [`!(${cpp.valueToCode(block, 'BOOL', cpp.ORDER_NONE)})`, 3];
cpp.forBlock.math_arithmetic = (block) => {
  const left = cpp.valueToCode(block, 'A', cpp.ORDER_NONE);
  const right = cpp.valueToCode(block, 'B', cpp.ORDER_NONE);
  if (block.getFieldValue('OP') === 'POWER') return [`std::pow(${left}, ${right})`, cpp.ORDER_ATOMIC];
  const operators = { ADD: '+', MINUS: '-', MULTIPLY: '*', DIVIDE: '/' };
  return [`${left} ${operators[block.getFieldValue('OP')]} ${right}`, 5];
};
cpp.forBlock.math_modulo = (block) => [`${cpp.valueToCode(block, 'DIVIDEND', cpp.ORDER_NONE)} % ${cpp.valueToCode(block, 'DIVISOR', cpp.ORDER_NONE)}`, 5];
cpp.forBlock.variables_get = (block) => [variableFieldName(block), cpp.ORDER_ATOMIC];
cpp.forBlock.variables_set = (block) => {
  const name = variableFieldName(block);
  const value = cpp.valueToCode(block, 'VALUE', cpp.ORDER_NONE);
  const declared = cpp.variableDeclarations;
  if (!declared) return `auto ${name} = ${value};\n`;
  if (declared.has(name)) return `${name} = ${value};\n`;
  declared.add(name);
  return `auto ${name} = ${value};\n`;
};
cpp.forBlock.controls_if = (block) => {
  let code = `if (${cpp.valueToCode(block, 'IF0', cpp.ORDER_NONE)}) {\n${cpp.statementToCode(block, 'DO0')}}`;
  if (block.getInput('ELSE')) code += ` else {\n${cpp.statementToCode(block, 'ELSE')}}`;
  return `${code}\n`;
};
cpp.forBlock.controls_repeat_ext = (block) => `for (int count = 0; count < ${cpp.valueToCode(block, 'TIMES', cpp.ORDER_NONE)}; ++count) {\n${cpp.statementToCode(block, 'DO')}}\n`;
cpp.forBlock.controls_whileUntil = (block) => {
  const condition = cpp.valueToCode(block, 'BOOL', cpp.ORDER_NONE);
  return `${block.getFieldValue('MODE') === 'UNTIL' ? `while (!(${condition}))` : `while (${condition})`} {\n${cpp.statementToCode(block, 'DO')}}\n`;
};
cpp.forBlock.controls_for = (block) => {
  const variable = block.getFieldValue('VAR');
  return `for (int ${variable} = ${cpp.valueToCode(block, 'FROM', cpp.ORDER_NONE)}; ${variable} <= ${cpp.valueToCode(block, 'TO', cpp.ORDER_NONE)}; ${variable} += ${cpp.valueToCode(block, 'BY', cpp.ORDER_NONE)}) {\n${cpp.statementToCode(block, 'DO')}}\n`;
};
cpp.forBlock.text_join = (block) => {
  const values = Array.from({ length: block.itemCount_ }, (_, i) => cpp.valueToCode(block, `ADD${i}`, cpp.ORDER_NONE));
  if (values.some((value) => !value)) return ['', cpp.ORDER_ATOMIC];
  return [`([&]() { std::ostringstream stream; ${values.map((value) => `stream << ${value};`).join(' ')} return stream.str(); }())`, cpp.ORDER_ATOMIC];
};
cpp.forBlock.text_length = (block) => [`static_cast<int>(std::string(${cpp.valueToCode(block, 'VALUE', cpp.ORDER_NONE)}).length())`, cpp.ORDER_ATOMIC];
registerLegacyBlocks(cpp, Blockly);
  return cpp;
}
