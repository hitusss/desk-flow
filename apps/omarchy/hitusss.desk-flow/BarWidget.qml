import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.mjs" as Model

BarWidget {
  id: root
  moduleName: "hitusss.desk-flow"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  property bool opened: false
  property var snapshot: null
  property bool showFlows: false
  property bool loopFlow: false
  property real target: 0
  readonly property string desk: snapshot?.desk || ""
  readonly property var session: snapshot?.session || null
  readonly property bool inFlow: !!session && session.phase !== "complete"
  readonly property bool ready: !!desk && snapshot.foreground && !snapshot.busy
  readonly property real heightCm: snapshot?.height || 0
  readonly property string heightLabel: strings.t("height").arg(Commons.I18n.formatNumber(heightCm, 1))
  readonly property var entries: !desk ? [] : showFlows ? snapshot.flows : snapshot.presets

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  function open() { opened = true }
  function close() { opened = false }
  function send(action, params = {}) {
    if (!socket.connected || !desk) return
    socket.write(JSON.stringify(Object.assign({ action, desk, at: Date.now() }, params)) + "\n")
    socket.flush()
  }
  function clock(seconds) {
    const part = n => Commons.I18n.formatNumber(n).padStart(2, Commons.I18n.formatNumber(0))
    const minutes = Math.floor(seconds / 60)
    return (minutes >= 60 ? Commons.I18n.formatNumber(Math.floor(minutes / 60)) + ":" : "")
      + part(minutes % 60) + ":" + part(seconds % 60)
  }
  onDeskChanged: {
    target = 0
    loopFlow = false
    showFlows = false
  }
  onOpenedChanged: {
    target = 0
    if (opened && !socket.connected) socket.connected = true
  }

  FileView {
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/desk-flow.lock"
    watchChanges: true
    printErrors: false
    onFileChanged: if (!socket.connected) socket.connected = true
  }
  Socket {
    id: socket
    path: Quickshell.env("XDG_RUNTIME_DIR") + "/desk-flow.sock"
    Component.onCompleted: connected = true
    onError: root.snapshot = null
    onConnectedChanged: if (!connected) root.snapshot = null
    parser: SplitParser {
      onRead: data => { root.snapshot = Model.decode(data) }
    }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: root.vertical || !root.desk ? "󱈹" : root.inFlow
      ? (root.session.phase === "paused" ? "󰏤 " : "󰐊 ") + root.clock(root.session.seconds)
      : "󱈹 " + root.heightLabel
    tooltipText: root.desk ? strings.t("tooltip") : "Desk Flow"
    active: root.snapshot?.busy === "moving" || root.session?.phase === "positioning"
    onPressed: mouseButton => {
      if (mouseButton === Qt.LeftButton) root.opened = !root.opened
      if (mouseButton === Qt.RightButton) root.send("stop")
    }
  }

  component Label: Text {
    width: parent.width
    color: Commons.Color.popups.text
    font.family: Style.font.family
    font.pixelSize: Style.font.body
    textFormat: Text.PlainText
    wrapMode: Text.Wrap
  }
  component Action: Button {
    foreground: Commons.Color.popups.text
    bordered: true
    opacity: enabled ? 1 : 0.45
    Layout.fillWidth: true
  }

  PopupCard {
    id: popup
    anchorItem: root
    owner: root
    bar: root.bar
    open: root.opened
    contentWidth: popup.fittedContentWidth(Style.space(340))
    contentHeight: popup.fittedContentHeight(column.implicitHeight)

    Column {
      id: column
      width: parent.width
      spacing: Style.space(10)

      RowLayout {
        width: parent.width
        Label {
          Layout.fillWidth: true
          text: !root.desk ? "Desk Flow" : root.heightLabel
          font.pixelSize: Style.font.subtitle
          font.bold: true
        }
        Action {
          visible: !!root.desk
          Layout.fillWidth: false
          enabled: root.ready
          iconText: "󰑐"
          tooltipText: strings.t("refresh")
          onClicked: root.send("refresh")
        }
        Action {
          visible: !!root.desk
          Layout.fillWidth: false
          foreground: Commons.Color.urgent
          iconText: "󰓛"
          text: strings.t("stop")
          onClicked: root.send("stop")
        }
      }
      Label {
        visible: !root.desk || !root.snapshot.foreground || root.snapshot.simulated
        text: !root.snapshot ? strings.t("offline") : !root.desk ? strings.t("connect")
          : !root.snapshot.foreground ? strings.t("foreground") : strings.t("simulator")
      }
      Action {
        width: parent.width
        visible: !root.desk || !root.snapshot.foreground
        text: strings.t("launch")
        onClicked: {
          root.bar.run("desk-flow")
          root.close()
        }
      }
      Label {
        visible: !!text
        color: Commons.Color.urgent
        text: root.snapshot?.error || ""
        maximumLineCount: 4
        elide: Text.ElideRight
      }
      Label {
        visible: !!root.session
        text: !root.session ? "" : strings.t("status").arg(strings.t(root.session.phase)).arg(root.session.name)
        font.bold: true
        maximumLineCount: 2
        elide: Text.ElideRight
      }
      Label {
        visible: root.inFlow
        text: !root.inFlow ? "" : strings.t("status").arg(root.clock(root.session.seconds)).arg(root.session.step)
          + (root.session.loop ? "  󰑖" : "")
        maximumLineCount: 2
        elide: Text.ElideRight
      }
      RowLayout {
        width: parent.width
        visible: root.inFlow
        Action {
          readonly property bool paused: root.session?.phase === "paused"
          enabled: !paused || root.ready
          text: strings.t(paused ? "resume" : "pause")
          onClicked: root.send(paused ? "resume" : "pause")
        }
        Action { text: strings.t("end"); onClicked: root.send("end") }
      }
      RowLayout {
        width: parent.width
        visible: !!root.desk && !root.inFlow
        enabled: root.ready
        readonly property real value: root.target || root.heightCm
        Action {
          text: "−"
          enabled: parent.value > (root.snapshot?.limits?.min || 0)
          onClicked: root.target = Math.max(root.snapshot.limits.min, parent.value - 1)
        }
        Label {
          Layout.fillWidth: true
          horizontalAlignment: Text.AlignHCenter
          text: strings.t("target").arg(Commons.I18n.formatNumber(parent.value, 1))
        }
        Action {
          text: "+"
          enabled: parent.value < (root.snapshot?.limits?.max || 0)
          onClicked: root.target = Math.min(root.snapshot.limits.max, parent.value + 1)
        }
        Action {
          text: strings.t("move")
          enabled: !!root.target && root.target !== root.heightCm
          onClicked: {
            root.send("move", { height: root.target })
            root.target = 0
          }
        }
      }
      RowLayout {
        width: parent.width
        visible: !!root.desk && !root.inFlow
        uniformCellSizes: true
        Action {
          text: strings.t("desk")
          selected: !root.showFlows
          onClicked: root.showFlows = false
        }
        Action {
          text: strings.t("flow")
          selected: root.showFlows
          onClicked: root.showFlows = true
        }
      }
      Action {
        width: parent.width
        visible: !!root.desk && !root.inFlow && root.showFlows && root.entries.length > 0
        text: strings.t("loop")
        iconText: root.loopFlow ? "󰄲" : "󰄱"
        selected: root.loopFlow
        onClicked: root.loopFlow = !root.loopFlow
      }
      Label {
        visible: !!root.desk && !root.inFlow && !root.entries.length
        text: strings.t(root.showFlows ? "emptyFlows" : "emptyPositions")
      }
      ListView {
        width: parent.width
        visible: !!root.desk && !root.inFlow && count > 0
        readonly property int rowHeight: Style.space(36)
        height: Math.max(0, Math.min(count, 5) * (rowHeight + spacing) - spacing)
        spacing: Style.space(4)
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: root.opened && !root.inFlow ? root.entries : []
        delegate: Action {
          required property var modelData
          width: ListView.view.width
          height: ListView.view.rowHeight
          enabled: root.ready
          leftAlign: true
          iconText: root.showFlows ? "󰐊" : "󱈹"
          text: root.showFlows ? Model.buttonLabel(modelData.name)
            : strings.t("position").arg(Model.buttonLabel(modelData.name)).arg(Commons.I18n.formatNumber(modelData.heightCm, 1))
          onClicked: {
            root.send(root.showFlows ? "start" : "preset", { id: modelData.id, loop: root.loopFlow })
            root.target = 0
          }
        }
      }
      Label {
        visible: !!root.desk && !root.snapshot.simulated
        text: strings.t("safety")
        font.pixelSize: Style.font.bodySmall
        opacity: 0.8
      }
    }
  }
}
