import Player, {
  CssFullscreenIcon,
  FullscreenIcon,
  PlayIcon,
  type Plugin,
  Progress,
  STATE_CLASS,
  TimeIcon,
  Util,
  VolumeIcon
} from 'xgplayer'
import * as AdEvents from '../events'
import type { AdsPlugin, AdsPluginConfig } from '../plugin'
import { AD_STATE_CLASS } from './adStateClass'
import { AdPlayIcon } from './plugins/adPlay'
import { AdProgress } from './plugins/adProgress'
import { AdTimeIcon } from './plugins/adTime'

export interface AdUIManagerOptions {
  player: Player
  plugin: AdsPlugin
}

interface ControlsPos {
  parentNode: HTMLElement | null
  previousSibling: ChildNode | null
  nextSibling: ChildNode | null
}

interface PluginConstructor {
  pluginName: string
  new (...args: any[]): any
}

type AdPluginWithStub = Plugin & {
  __adStub__?: HTMLElement | null
}

export class AdUIManager {
  player: Player
  config: AdsPluginConfig | Record<string, any>
  adPlugin: AdsPlugin
  adUIPlugins: Array<[Plugin, Plugin | null]>
  fragment: DocumentFragment
  /**
   * 存储 controls 位置信息
   */
  controlsPos: ControlsPos | null
  /**
   * 装饰的广告UI插件列表, 如果没有被装饰的对象也依然允许展示
   */
  decoratedAdPluginList: Array<[PluginConstructor, PluginConstructor | null]>

  constructor(
    config: AdsPluginConfig | Record<string, any>,
    options: AdUIManagerOptions
  ) {
    const { player, plugin } = options
    this.player = player
    this.config = config
    this.adPlugin = plugin
    this.adUIPlugins = []

    // 使用一个fragment容器去来回替换装饰的广告UI插件和普通的插件，
    // 如果只是简单的css隐藏，会导致播放器的插件顺序发生变化，
    // 样式会有问题，比如容器中的第一个子节点样式无法同时应用于装饰插件和普通插件
    this.fragment = document.createDocumentFragment()
    this.controlsPos = null
    this.decoratedAdPluginList = [
      [PlayIcon, AdPlayIcon],
      [TimeIcon, AdTimeIcon],
      [Progress, AdProgress],
      [VolumeIcon, null],
      [CssFullscreenIcon, null],
      [FullscreenIcon, null]
    ]

    this.init()
    this.initEvents()
  }

  init(): void {
    const { player, adUIPlugins, fragment, decoratedAdPluginList } = this

    decoratedAdPluginList.forEach(([targetClass, decoratorClass]) => {
      const targetPlugin = player.getPlugin(targetClass.pluginName) as Plugin | null
      if (targetPlugin) {
        let newDecoratorPlugin: Plugin | null = null
        if (decoratorClass && !player.getPlugin(decoratorClass.pluginName)) {
          player.registerPlugin(decoratorClass)
          newDecoratorPlugin = player.getPlugin(
            decoratorClass.pluginName
          ) as Plugin | null
          if (newDecoratorPlugin?.root) {
            fragment.appendChild(newDecoratorPlugin.root)
            if (newDecoratorPlugin.extraEls?.length) {
              newDecoratorPlugin.extraEls.forEach((el) => {
                fragment.appendChild(el)
              })
            }
          }
        }

        adUIPlugins.push([
          targetPlugin /* target plugin */,
          newDecoratorPlugin /* override plugin, maybe null */
        ])
      }
    })
  }

  destroy(): void {
    this.fragment = null as unknown as DocumentFragment
    this.adUIPlugins = []
    this.decoratedAdPluginList = []
    this.adPlugin = null as unknown as AdsPlugin
    this.player = null as unknown as Player
  }

  initEvents(): void {
    const { adPlugin, player } = this

    adPlugin.on(AdEvents.AD_PLAY, () => {
      const { NO_START, PAUSED, ENDED, ERROR, REPLAY, LOADING } = STATE_CLASS
      const clsList = [NO_START, PAUSED, ENDED, ERROR, REPLAY, LOADING]
      clsList.forEach((cls) => {
        player.removeClass(cls)
      })
    })

    adPlugin.on(AdEvents.AD_START, () => {
      this.showAdContainer()
    })
    adPlugin.on(AdEvents.AD_COMPLETE, ({ hasNextInPod }: { hasNextInPod?: boolean }) => {
      if (!hasNextInPod) {
        this.hideAdContainer()
      }
    })
    adPlugin.on(AdEvents.AD_SKIPPED, () => {
      this.hideAdContainer()
    })
    adPlugin.on(AdEvents.AD_ERROR, () => {
      this.hideAdContainer()
    })
  }

  showAdContainer(): void {
    const { player } = this

    if (player.root && !Util.hasClass(player.root, AD_STATE_CLASS.START)) {
      Util.addClass(player.root, AD_STATE_CLASS.START)
    }
  }

  hideAdContainer(): void {
    const { player } = this

    if (player.root && Util.hasClass(player.root, AD_STATE_CLASS.START)) {
      Util.removeClass(player.root, AD_STATE_CLASS.START)
    }
  }

  showAdUI(): void {
    const { player, config, adUIPlugins, fragment: fragmentContainer } = this

    // Allowed Ad UI Plugins
    adUIPlugins.forEach(([normalPlugin, overrideAdPlugin]) => {
      if (!overrideAdPlugin) {
        return
      }
      const { root: adRoot, extraEls: adExtraEls } = overrideAdPlugin
      const { root: normalRoot, extraEls: normalExtraEls } = normalPlugin
      if (!adRoot || !normalRoot) {
        return
      }
      if (fragmentContainer.contains(adRoot)) {
        fragmentContainer.removeChild(adRoot)
      }
      // handle extra elements except root
      if (Array.isArray(adExtraEls) && adExtraEls.length) {
        adExtraEls.forEach((adEl, index) => {
          if (fragmentContainer.contains(adEl)) {
            fragmentContainer.removeChild(adEl)
          }
          const normalEl = normalExtraEls?.[index]
          if (normalEl?.parentNode) {
            // show ad extra dom
            normalEl.parentNode.insertBefore(adEl, normalEl)
            // hide normal extra dom
            fragmentContainer.appendChild(normalEl)
          }
        })
      }
      // The ad plugin and the target plugin swap positions
      normalRoot.parentNode?.insertBefore(adRoot, normalRoot)
      fragmentContainer.appendChild(normalRoot)
    })

    // Non-Ad UI Plugins
    const otherPlugins = this._getNonAdPlugin()
    otherPlugins
      .filter(
        (plugin): plugin is AdPluginWithStub & { root: HTMLElement } => !!plugin.root
      )
      .forEach((plugin) => {
        const { root } = plugin

        if (!plugin.__adStub__) {
          plugin.__adStub__ = Util.createDom('xg-ad-stub', '', {})
        }

        if (plugin.__adStub__) {
          root.parentNode?.insertBefore(plugin.__adStub__, root)
        }
        fragmentContainer.appendChild(root)
      })

    // start插件比较特殊需要单独处理
    const startPlugin = player.getPlugin('start')
    if (startPlugin) {
      startPlugin.hide()
    }

    if (config.controls === false && player.controls) {
      this.hideControls()
    }

    // 广告播控UI展示的时候，一定需要展示容器。反之是不一定的，比如非线形广告，也是需要展示广告容器的
    this.showAdContainer()

    player.addClass(AD_STATE_CLASS.UI_SHOW)
  }

  hideAdUI(): void {
    const { player, config, adUIPlugins, fragment: fragmentContainer } = this

    // Allowed Ad UI Plugins
    adUIPlugins.forEach(([normalPlugin, overrideAdPlugin]) => {
      if (!overrideAdPlugin) {
        return
      }
      const { root: adRoot, extraEls: adExtraEl } = overrideAdPlugin
      const { root: normalRoot, extraEls: normalExtraEl } = normalPlugin
      if (!adRoot || !normalRoot) {
        return
      }
      if (fragmentContainer.contains(normalRoot)) {
        fragmentContainer.removeChild(normalRoot)
      }
      if (!fragmentContainer.contains(adRoot)) {
        adRoot.parentNode?.insertBefore(normalRoot, adRoot)
        fragmentContainer.appendChild(adRoot)
      }
      // handle extra elements except root
      if (Array.isArray(normalExtraEl) && normalExtraEl?.length) {
        normalExtraEl.forEach((normalEl, index) => {
          if (fragmentContainer.contains(normalEl)) {
            fragmentContainer.removeChild(normalEl)
          }
          const adEl = adExtraEl?.[index]
          if (adEl?.parentNode) {
            // show normal extra dom
            adEl.parentNode.insertBefore(normalEl, adEl)
            // hide ad extra dom
            fragmentContainer.appendChild(adEl)
          }
        })
      }
    })

    // Non-Ad UI Plugins
    const otherPlugins = this._getNonAdPlugin()
    otherPlugins
      .filter(
        (plugin): plugin is AdPluginWithStub & { root: HTMLElement } => !!plugin.root
      )
      .forEach((plugin) => {
        const { root } = plugin

        if (fragmentContainer.contains(root)) {
          fragmentContainer.removeChild(root)
        }

        plugin.__adStub__?.parentNode?.insertBefore(root, plugin.__adStub__)
      })

    if (
      config.controls === false &&
      fragmentContainer.contains(player.controls?.root ?? null)
    ) {
      this.showControls()
    }

    // start插件比较特殊需要单独处理
    const startPlugin = player.getPlugin('start')
    if (startPlugin) {
      const disableAnimate = startPlugin.config.disableAnimate
      const isShowPause = startPlugin.config.isShowPause
      if (!disableAnimate) {
        startPlugin.config.disableAnimate = true
        startPlugin.config.isShowPause = false
      }
      player.once('play', () => {
        setTimeout(() => {
          startPlugin.config.disableAnimate = disableAnimate
          startPlugin.config.disableAnimate = isShowPause
        }, 10)
      })
    }

    player.removeClass(AD_STATE_CLASS.UI_SHOW)
  }

  hideControls(): void {
    const { player, config, fragment } = this
    if (config.controls === false && player.controls?.root) {
      const controlRoot = player.controls.root
      const parentNode = controlRoot.parentElement
      const previousSibling = controlRoot.previousSibling
      const nextSibling = controlRoot.nextSibling

      this.controlsPos = {
        parentNode,
        previousSibling,
        nextSibling
      }
      fragment.appendChild(controlRoot)
    }
  }

  showControls(): void {
    const { player, config, fragment } = this
    if (config.controls === false && player.controls?.root) {
      if (!this.controlsPos) {
        return
      }
      const controlRoot = player.controls.root
      if (fragment.contains(controlRoot)) {
        fragment.removeChild(controlRoot)
      }

      // Restore nodes to their original location
      const { parentNode, previousSibling, nextSibling } = this.controlsPos
      if (parentNode) {
        if (nextSibling) {
          parentNode.insertBefore(controlRoot, nextSibling)
        } else if (previousSibling) {
          parentNode.insertBefore(controlRoot, previousSibling.nextSibling)
        } else {
          parentNode.appendChild(controlRoot)
        }
      }

      this.controlsPos = null
    }
  }

  /**
   * 获取非广告UI插件（目前只处理controls内的插件）
   */
  private _getNonAdPlugin(): AdPluginWithStub[] {
    const { player, decoratedAdPluginList } = this
    const allowedNames: string[] = []
    decoratedAdPluginList.forEach(([targetClass, decoratorClass]) => {
      allowedNames.push(targetClass.pluginName.toLowerCase())
      if (decoratorClass) {
        allowedNames.push(decoratorClass.pluginName.toLowerCase())
      }
    })
    const controlPlugins = (player.controls?.plugins() || []) as AdPluginWithStub[]
    const otherPlugins = controlPlugins.filter(
      (plugin) => allowedNames.indexOf(plugin.pluginName.toLowerCase()) === -1
    )

    return otherPlugins
  }
}
