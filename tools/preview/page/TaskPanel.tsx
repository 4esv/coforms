// Four pieces of real work, one press each. The panel stands over the product
// and not in front of it: whoever wants to look around closes it or ignores it.

import { Icon } from '@astryxdesign/core/Icon'
import { IconButton } from '@astryxdesign/core/IconButton'
import { type ReactNode, useState } from 'react'
import { TASKS, type TaskName } from '../tasks.js'
import { openTask, showTasks, useHost } from './host.js'
import css from './page.module.css'

export function TaskPanel(): ReactNode {
  const { people, opened } = useHost()
  const [going, setGoing] = useState<TaskName | undefined>(undefined)
  const go = async (name: TaskName): Promise<void> => {
    if (going !== undefined) return
    setGoing(name)
    await openTask(name)
    setGoing(undefined)
  }
  return (
    <section className={css.tasks} aria-label="Tasks to start with" data-task-panel="">
      <header>
        <div>
          <h2>Start with a task</h2>
          <p>Each one opens as the person who does this work.</p>
        </div>
        <IconButton
          label="Close the tasks"
          icon={<Icon icon="close" size="sm" />}
          variant="ghost"
          size="sm"
          onClick={() => showTasks(false)}
          data-close-tasks=""
        />
      </header>
      <ul>
        {TASKS.map((task) => {
          const person = people.find((each) => each.email === task.email)
          if (person === undefined) return null
          const done = opened.includes(task.name)
          return (
            <li key={task.name}>
              <button
                type="button"
                onClick={() => void go(task.name)}
                aria-busy={going === task.name}
                data-task={task.name}
              >
                <span className={css.taskText}>
                  <strong>{task.title}</strong>
                  <span>{task.does}</span>
                  <span>
                    {person.displayName}, {person.title}
                  </span>
                </span>
                {done ? <span className={css.taskDone}>Opened</span> : null}
                <Icon icon="chevronRight" size="sm" color="secondary" />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
