// #266: the landing page in a browser. The page is whole without it. Each of
// the three pieces runs the engine or the data of the demo university.

import './hero.js'
import './desk.js'
import './months.js'

// A time off form that needs no manager up to 5 days: the test beside it fails.
const limit = document.getElementById('limit')
const show = () => {
  const { value } = limit.querySelector('input:checked')
  limit.closest('section').dataset.limit = value
}
limit.disabled = false
limit.addEventListener('change', show)
show()
