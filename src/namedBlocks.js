export function registerNamedAccessBlocks(name, kind, generator, Blockly) {
  const slug = `${kind}_${name}`.replace(/\W/g, '_');
  const getType = `named_get_${slug}`;
  const setType = `named_set_${slug}`;
  if (!Blockly.Blocks[getType]) {
    Blockly.Blocks[getType] = { init() { this.appendDummyInput().appendField(name); this.setOutput(true); this.setColour(260); } };
    generator.forBlock[getType] = () => [kind === 'PTR' ? `*${name}` : name, generator.ORDER_ATOMIC];
  }
  if (!Blockly.Blocks[setType]) {
    Blockly.Blocks[setType] = { init() { this.appendValueInput('VALUE').appendField(`${name} 設為`); this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(260); } };
    generator.forBlock[setType] = (block) => `${name} = ${generator.valueToCode(block, 'VALUE', generator.ORDER_NONE) || '0'};\n`;
  }
  if (kind === 'PTR') {
    const addressType = `named_address_${slug}`;
    if (!Blockly.Blocks[addressType]) {
      Blockly.Blocks[addressType] = { init() { this.appendDummyInput().appendField(`&${name}`); this.setOutput(true); this.setColour(260); } };
      generator.forBlock[addressType] = () => [`&${name}`, generator.ORDER_ATOMIC];
    }
  }
  return [getType, setType, ...(kind === 'PTR' ? [`named_address_${slug}`] : [])];
}

export function registerNamedContainerBlocks(name, family, generator, Blockly) {
  const slug = `${family}_${name}`.replace(/\W/g, '_');
  const common = family === 'Array'
    ? ['array_name','array_content','operate[]']
    : family === 'Vector' || family === 'Deque'
      ? ['push_back','emplace_back','push_range','pop_back','insert','insert_range','erase','swap','assign','assign_range','resize', ...(family === 'Vector' ? ['capacity','reserve'] : []), 'operate[]','front','back','clear','size','empty','max_size','iter', ...(family === 'Deque' ? ['push_front','emplace_front','prepend_range','pop_front'] : [])]
      : family === 'Stack' || family === 'Queue' || family === 'Priority_Queue'
        ? ['push','emplace','pop','swap','size','empty', family === 'Queue' ? 'front' : 'top']
        : family === 'Pair' ? ['first','second','make_Pair']
          : family === 'Bitset' ? ['operate[]','size','set','count','test','true']
            : ['insert','erase','extract','merge','swap','clear','size','empty','max_size','find','find_index','iter', ...(family.includes('Map') || family === 'Map' || family === 'Multimap' ? ['make_Map'] : [])];
  return common.map((operation) => {
    const type = `named_${slug}_${operation}`;
    const returnsValue = ['size','empty','front','back','top','first','second','count','test','find','find_index','capacity','max_size','iter','operate[]','array_name','array_content','true','make_Pair','make_Map'].includes(operation);
    const takesValue = ['push','push_back','emplace','emplace_back','push_front','emplace_front','push_range','prepend_range','insert','insert_range','erase','set','test','find','find_index','assign','assign_range','resize','reserve','operate[]','extract','merge','swap'].includes(operation);
    if (!Blockly.Blocks[type]) {
      Blockly.Blocks[type] = { init() {
        if (takesValue) this.appendValueInput('VALUE').appendField(`${name}.${operation}`);
        else this.appendDummyInput().appendField(`${name}.${operation}()`);
        if (returnsValue) this.setOutput(true); else { this.setPreviousStatement(true); this.setNextStatement(true); }
        this.setColour(260);
      } };
      generator.forBlock[type] = (block) => {
        const argument = takesValue ? generator.valueToCode(block, 'VALUE', generator.ORDER_NONE) || '0' : '';
        let expression = `${name}.${operation}(${argument})`;
        if (operation === 'operate[]') expression = `${name}[${argument}]`;
        else if (operation === 'array_name') expression = name;
        else if (operation === 'array_content') expression = `{}`;
        else if (operation === 'first' || operation === 'second') expression = `${name}.${operation}`;
        else if (operation === 'iter') expression = `std::next(${name}.begin(), ${argument || '0'})`;
        else if (operation === 'find_index') expression = `std::distance(${name}.begin(), ${name}.find(${argument || '0'}))`;
        else if (operation === 'true') expression = `${name}.all()`;
        else if (operation === 'make_Pair') expression = `std::make_pair(${argument || '0'}, ${argument || '0'})`;
        else if (operation === 'make_Map') expression = `std::make_pair(${argument || '0'}, ${argument || '0'})`;
        else if (operation === 'push_range' || operation === 'prepend_range') expression = `for (const auto& item : ${argument}) ${name}.${operation === 'prepend_range' ? 'push_front' : ['Stack','Queue','Priority_Queue'].includes(family) ? 'push' : 'push_back'}(item)`;
        else if (operation === 'insert_range') expression = `${name}.insert(${name}.end(), ${argument}.begin(), ${argument}.end())`;
        else if (operation === 'assign_range') expression = `${name}.assign(${argument}.begin(), ${argument}.end())`;
        else if (operation === 'insert' && ['Vector','Deque'].includes(family)) expression = `${name}.insert(${name}.end(), ${argument})`;
        else if (operation === 'erase' && ['Vector','Deque'].includes(family)) expression = `${name}.erase(${name}.begin() + ${argument})`;
        else if (operation === 'assign') expression = `${name}.assign(1, ${argument})`;
        return returnsValue ? [expression, generator.ORDER_ATOMIC] : `${expression};\n`;
      };
    }
    return { kind: 'block', type };
  });
}

export function registerNamedContainerDeclaration(name, family, generator, Blockly) {
  const type = `named_define_${family}_${name}`.replace(/\W/g, '_');
  if (!Blockly.Blocks[type]) {
    Blockly.Blocks[type] = { init() {
      if (family === 'Bitset') this.appendDummyInput().appendField(`定義 ${family}`).appendField(new Blockly.FieldNumber(8, 1, 4096, 1), 'SIZE').appendField(name);
      else this.appendDummyInput().appendField(`定義 ${family}`).appendField(new Blockly.FieldDropdown([['int','int'],['long long','long long'],['float','float'],['double','double'],['char','char'],['string','std::string']]), 'TYPE').appendField(name);
      this.setPreviousStatement(true); this.setNextStatement(true); this.setColour(260);
    } };
    generator.forBlock[type] = (block) => {
      const valueType = block.getFieldValue('TYPE') || 'int';
      const declarations = {
        Vector: `std::vector<${valueType}> ${name};`, Deque: `std::deque<${valueType}> ${name};`,
        Set: `std::set<${valueType}> ${name};`, Unordered_set: `std::unordered_set<${valueType}> ${name};`, Multiset: `std::multiset<${valueType}> ${name};`, Flat_set: `std::set<${valueType}> ${name};`,
        Map: `std::map<${valueType}, ${valueType}> ${name};`, Unordered_map: `std::unordered_map<${valueType}, ${valueType}> ${name};`, Multimap: `std::multimap<${valueType}, ${valueType}> ${name};`,
        Pair: `std::pair<${valueType}, ${valueType}> ${name};`, Stack: `std::stack<${valueType}> ${name};`, Queue: `std::queue<${valueType}> ${name};`, Priority_Queue: `std::priority_queue<${valueType}> ${name};`, Bitset: `std::bitset<${block.getFieldValue('SIZE') || 8}> ${name};`,
      };
      return `${declarations[family] || `${valueType} ${name};`}\n`;
    };
  }
  return type;
}
