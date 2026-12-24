import { expect, test } from 'vitest'
import { callEntries, parseConnector } from '../engine/connector.js'
import { parse } from '../engine/definition.js'
import { compileSql } from '../engine/sql.js'

// Issue #85, SE-7, A3: a flow calls a named query of a connector with
// parameters. A flow definition never holds SQL.

function definitionWith(call: Record<string, unknown>): string {
  return JSON.stringify({
    schemaVersion: 2,
    steps: [{ key: 'request', targets: [{ starter: 'starter' }], calls: [call] }],
  })
}

test('#85 SE-7 a flow that holds raw SQL fails validation and names the path', () => {
  for (const call of [
    { operation: 'sis.enroll', sql: 'delete from students' },
    { operation: 'sis.enroll', query: 'delete from students' },
  ]) {
    expect(() => parse(definitionWith(call))).toThrow(/steps\.request\.calls\[0\]\.(sql|query)/)
  }
  expect(() => parse(definitionWith({ operation: 'delete from students' }))).toThrow(
    /steps\.request\.calls\[0\]\.operation/
  )
})

test('#85 SE-7 a call carries its parameters and only the outcomes it names make it', () => {
  const definition = parse(
    definitionWith({
      operation: 'sis.enroll',
      outcomes: ['approve'],
      params: { student: { var: 'studentId' }, by: { var: 'context.user' }, gone: { var: 'no' } },
    }).replace('"calls"', '"outcomes":["approve","reject"],"calls"')
  )
  const step = definition.steps[0] as (typeof definition.steps)[number]
  const context = { instanceId: 'i1', values: { studentId: "1'; drop table x" }, user: 'user:lee' }

  expect(callEntries(step, { ...context, outcome: 'approve' })).toEqual([
    {
      operation: 'connector:sis.enroll',
      target: 'sis',
      payload: {
        instanceId: 'i1',
        step: 'request',
        params: { student: "1'; drop table x", by: 'user:lee' },
      },
    },
  ])
  expect(callEntries(step, { ...context, outcome: 'reject' })).toEqual([])
  expect(() => parse(definitionWith({ operation: 'sis.enroll', outcomes: ['approve'] }))).toThrow(
    /calls\[0\]\.outcomes/
  )
})

test('#85 SE-7 a placeholder becomes a bound parameter, and text that looks like one does not', () => {
  const query = `select ':a', ":b", x::text, -- :c
    /* :d */ :id from t where a = :id and b = :other`
  expect(compileSql(query, 'postgres')).toMatchObject({
    text: query.replace(/:id from/, '$1 from').replace('= :id and b = :other', '= $1 and b = $2'),
    params: ['id', 'other'],
  })
  expect(compileSql("select $q$ :a $q$, E'\\' :b', :c", 'postgres').params).toEqual(['c'])
  expect(compileSql('select [a:b] from t where c = :c', 'sqlserver')).toMatchObject({
    text: 'select [a:b] from t where c = @p1',
    params: ['c'],
  })
  for (const unsafe of ["select 'open", 'select 1 /* open', 'select $1, :a']) {
    expect(() => compileSql(unsafe, 'postgres')).toThrow()
  }
})

test('#85 SE-7 a SQL Server read that could write is refused when configured', () => {
  const configure = (query: string, access: string) =>
    parseConnector('sis', {
      kind: 'sql',
      dialect: 'sqlserver',
      secret: 'sis',
      operations: [{ name: 'q', access, query }],
    })

  for (const query of [
    'delete from students',
    'select 1 delete from students',
    'select 1; select 2',
    'select * into copy from students',
    'with a as (select 1 x) update students set name = 1',
    'select 1 commit drop table students',
    'exec sp_who',
  ]) {
    expect(() => configure(query, 'read'), query).toThrow(/operations\[0\]\.query/)
    expect(() => configure(query, 'write'), query).not.toThrow()
  }
  expect(() =>
    configure("select [update], 'delete' from students where id = :id;", 'read')
  ).not.toThrow()
  // SQL Server nests comments and ends a line comment at a carriage return, so
  // neither may hide a write from the check.
  for (const query of [
    "select 1 /* /* */ ' */ delete from students --'",
    'select 1 -- note\r delete from students',
  ]) {
    expect(() => configure(query, 'read'), query).toThrow(/operations\[0\]\.query/)
  }
})
