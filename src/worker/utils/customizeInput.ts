import { arrayOf, booleanValue, isObject, mapOf, numberValue, objectOf, stringValue } from './input'

const strings = (...keys: string[]) => objectOf(Object.fromEntries(keys.map(key => [key, stringValue])))
const lightDark = strings('light', 'dark')
// The adapters support either editable row arrays or their YAML map form.
const keyValues = (value: unknown) => arrayOf(strings('key', 'value'))(value) || mapOf(stringValue)(value)
const links = (value: unknown) => arrayOf(strings('name', 'path', 'icon'))(value) || mapOf(strings('path', 'icon'))(value)
const page = objectOf({ frontMatter: isObject, body: stringValue })

const panels = new Map<string, (value: unknown) => boolean>([
  ['site-basic', strings('title', 'subtitle', 'description', 'author', 'language', 'timezone', 'url')],
  ['about-page', page],
  ['redefine-basic', objectOf({ info: strings('title', 'subtitle', 'author', 'url') })],
  ['redefine-visual', objectOf({
    defaults: strings('favicon', 'logo', 'avatar'), colors: strings('primary', 'secondary', 'default_mode'),
  })],
  ['redefine-home-banner', objectOf({
    enable: booleanValue, style: stringValue, image: lightDark, title: stringValue,
    subtitle: objectOf({
      text: arrayOf(stringValue), typing_speed: numberValue, backing_speed: numberValue,
      starting_delay: numberValue, backing_delay: numberValue, loop: booleanValue, smart_backspace: booleanValue,
    }),
    text_color: lightDark,
    social_links: objectOf({ enable: booleanValue, style: stringValue, links: keyValues, qrs: keyValues }),
  })],
  ['redefine-navigation', objectOf({
    navbar: objectOf({
      auto_hide: booleanValue,
      color: objectOf({ left: stringValue, right: stringValue, transparency: numberValue }),
      search: objectOf({ enable: booleanValue, preload: booleanValue }), links,
    }),
    sidebar: objectOf({ position: stringValue, announcement: stringValue, show_on_mobile: booleanValue, links }),
  })],
  ['redefine-bookmarks', objectOf({
    page, categories: arrayOf(objectOf({ category: stringValue, icon: stringValue, items: arrayOf(strings('name', 'link', 'description', 'image')) })),
  })],
  ['redefine-links', objectOf({
    page, categories: arrayOf(objectOf({ links_category: stringValue, has_thumbnail: booleanValue, list: arrayOf(strings('name', 'description', 'link', 'avatar', 'thumbnail')) })),
  })],
  ['redefine-page-templates', objectOf({ friends_column: numberValue, tags_style: stringValue })],
])

export function validPanelData(panelId: string, data: unknown): boolean {
  const validate = panels.get(panelId)
  return validate ? validate(data) : isObject(data)
}
