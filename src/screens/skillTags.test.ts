import { describe, expect, it } from 'vitest'
import {
  decodeSkillTags,
  encodeSkillTags,
  hasSkillTagCandidate,
  restoreSkillTags,
  splitSkillTags,
} from './skillTags'

const names = new Set(['code-review', 'alma手机端迭代交付', 'b2'])

describe('splitSkillTags', () => {
  it('splits a known tag at the start, middle and end', () => {
    expect(splitSkillTags('<code-review> please review', names)).toEqual([
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: ' please review' },
    ])
    expect(splitSkillTags('run <code-review> now', names)).toEqual([
      { type: 'text', text: 'run ' },
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: ' now' },
    ])
    expect(splitSkillTags('please\n<code-review>', names)).toEqual([
      { type: 'text', text: 'please\n' },
      { type: 'skill', name: 'code-review' },
    ])
    expect(splitSkillTags('<code-review>', names)).toEqual([
      { type: 'skill', name: 'code-review' },
    ])
  })

  it('splits CJK names and several chips in a row', () => {
    expect(
      splitSkillTags('<alma手机端迭代交付> <code-review> 做一下', names),
    ).toEqual([
      { type: 'skill', name: 'alma手机端迭代交付' },
      { type: 'text', text: ' ' },
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: ' 做一下' },
    ])
  })

  it('leaves unknown names and html-like tags as text', () => {
    for (const text of [
      'git show <sha> and bump <ver>',
      'open <threadId>',
      'make it <b>bold</b>',
      '<b> alone',
    ])
      expect(splitSkillTags(text, names)).toEqual([{ type: 'text', text }])
  })

  it('needs a name without spaces', () => {
    for (const text of ['<code review> hi', '<> hi', '< code-review> hi'])
      expect(splitSkillTags(text, names)).toEqual([{ type: 'text', text }])
  })

  it('chips a known tag wherever it sits, like the desktop renderer', () => {
    expect(splitSkillTags('x<code-review> y', names)).toEqual([
      { type: 'text', text: 'x' },
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: ' y' },
    ])
    expect(splitSkillTags('(<code-review>)', names)).toEqual([
      { type: 'text', text: '(' },
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: ')' },
    ])
    expect(splitSkillTags('<code-review>, then', names)).toEqual([
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: ', then' },
    ])
    expect(splitSkillTags('<<code-review>> hi', names)).toEqual([
      { type: 'text', text: '<' },
      { type: 'skill', name: 'code-review' },
      { type: 'text', text: '> hi' },
    ])
  })

  it('returns the text untouched when no names are known', () => {
    expect(splitSkillTags('<code-review> hi', new Set())).toEqual([
      { type: 'text', text: '<code-review> hi' },
    ])
    expect(splitSkillTags('', names)).toEqual([])
  })
})

describe('hasSkillTagCandidate', () => {
  it('spots bracketed words without spaces', () => {
    expect(hasSkillTagCandidate('<code-review> hi')).toBe(true)
    expect(hasSkillTagCandidate('show <sha>')).toBe(true)
    expect(hasSkillTagCandidate('a<b>c')).toBe(true)
    expect(hasSkillTagCandidate('1 < 2 > 0')).toBe(false)
    expect(hasSkillTagCandidate('plain text')).toBe(false)
  })
})

describe('skill tag placeholders', () => {
  it('round-trips known tags and leaves others alone', () => {
    const text = '<alma手机端迭代交付> fix <sha> with <code-review>'
    const encoded = encodeSkillTags(text, names)
    expect(encoded).not.toContain('<alma')
    expect(encoded).not.toContain('<code-review>')
    expect(encoded).toContain('<sha>')
    expect(decodeSkillTags(encoded)).toEqual([
      { type: 'skill', name: 'alma手机端迭代交付' },
      { type: 'text', text: ' fix <sha> with ' },
      { type: 'skill', name: 'code-review' },
    ])
    expect(restoreSkillTags(encoded)).toBe(text)
  })

  it('uses only characters markdown treats as text', () => {
    expect(encodeSkillTags('<b2> go', names)).toMatch(
      /^\uE000[0-9a-f.]+\uE001 go$/,
    )
    expect(encodeSkillTags('<b2> go', new Set())).toBe('<b2> go')
  })
})
