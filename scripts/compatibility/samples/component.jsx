import React, { Component, useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import { z, a } from './helpers'
import fs from 'node:fs'

export function Profile({ user, items, onSelect }) {
  const [count, setCount] = useState(0)
  if (!user) return null
  const [name] = useState(user.name)
  useEffect(() => {
    setCount(count + 1)
    document.title = name
  }, [])
  return (
    <div onClick={() => onSelect(user)} class="profile">
      <img src={user.image} />
      <a href="#" target="_blank" onClick={onSelect}>click here</a>
      <a href="https://example.com" target="_blank"></a>
      {items.map((item, index) => <li key={index} tabIndex="5">{item}</li>)}
      {items.map((item) => <Row {...item} />)}
      {items.length && <span aria-foo="1" role="buton">"quoted"</span>}
      <input type="text" autoFocus value="fixed" />
      <iframe src="javascript:void(0)" />
      <marquee accessKey="s" onMouseOver={() => {}}>{'text'}</marquee>
      <video src="a.mp4"></video>
      <h1></h1><html></html>
      <button style="color: red" dangerouslySetInnerHTML={{ __html: name }}>x</button>
      <label>Name</label><select onBlur={onSelect}><option selected>1</option></select>
      <ul role="button" aria-hidden="true" tabIndex={0}></ul>
      <></>
    </div>
  )
}

class Row extends Component {
  static propTypes = { title: PropTypes.string, unused: PropTypes.object, options: PropTypes.any }
  state = { open: false, unusedState: 1 }
  componentWillMount() { this.setState({ open: true }) }
  componentDidMount() { this.setState({ open: !this.state.open }); this.state.open = false }
  componentDidUpdate() { this.setState({}) }
  shouldComponentUpdate() { return true }
  handle() { return this.refs.input }
  render() {
    const { title } = this.props
    return <p ref="input" onClick={this.handle.bind(this)} title={ title } title="b" >{this.props.missing}<br>text</br></p>
  }
}

export default React.createClass ? Row : () => { return <Row children="a" title={"b"}></Row> }

export const Context = React.createContext(null)
export const Provider = ({ children }) => <Context.Provider value={{ a, z, fs }}>{children}</Context.Provider>
